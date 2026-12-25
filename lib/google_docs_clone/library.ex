defmodule GoogleDocsClone.Library do
  @moduledoc """
  The documents on someone's home page: their own, those shared with their email address,
  and those they opened with a link. Without an account, it's the ones they opened.
  """

  import Ecto.Query

  alias GoogleDocsClone.{DocumentMember, Documents, DocumentVisit, Markdown, Repo, Sharing}
  alias GoogleDocsClone.Accounts.User

  @limit 60
  @preview_length 1500
  @max_words 10
  @context_before 40
  @context_after 120

  @type entry :: %{
          id: String.t(),
          kind: String.t(),
          title: String.t(),
          updated_at: DateTime.t(),
          owner: String.t() | nil,
          owned?: boolean(),
          preview: GoogleDocsClone.Delta.delta() | GoogleDocsClone.Design.design(),
          found: [{String.t(), boolean()}] | nil
        }

  @doc """
  The latest documents in a view: `"owned"`, `"shared"`, `"trash"` or all of them. With a
  `search`, only those with all of its words, and with the text around the first in `found`.
  """
  @spec list(%User{} | [String.t()], String.t() | nil, String.t()) ::
          %{documents: [entry()], more?: boolean()}
  def list(viewer, view \\ nil, search \\ "") do
    words = search |> String.split() |> Enum.take(@max_words)

    documents =
      viewer
      |> query(view)
      |> without_unused()
      |> search(words)
      |> limit(@limit + 1)
      |> select([document: d, owner: o], %{
        id: d.id,
        kind: d.kind,
        title: d.title,
        updated_at: d.updated_at,
        owner_id: d.owner_id,
        owner: o.name,
        preview: d.preview,
        text: fragment("substr(?, 1, ?)", d.content, @preview_length)
      })
      |> with_content(words)
      |> Repo.all()

    %{
      documents: documents |> Enum.take(@limit) |> Enum.map(&entry(&1, viewer, words)),
      more?: length(documents) > @limit
    }
  end

  defp query(%User{} = user, view) do
    email = user.email |> String.trim() |> String.downcase()
    shared = from m in DocumentMember, where: m.email == ^email, select: m.document_id
    owned = dynamic([d], d.owner_id == ^user.id)

    listed =
      case view do
        "owned" -> owned
        "shared" -> dynamic([d, v], is_nil(d.owner_id) or d.owner_id != ^user.id)
        _ -> true
      end

    query =
      from d in Documents,
        as: :document,
        left_join: v in DocumentVisit,
        on: v.document_id == d.id and v.user_id == ^user.id,
        left_join: o in User,
        as: :owner,
        on: o.id == d.owner_id,
        where: ^listed

    if view == "trash" do
      from d in query,
        where: ^owned,
        where: not is_nil(d.trashed_at),
        order_by: [desc: d.trashed_at]
    else
      from([d, v] in query,
        where: d.owner_id == ^user.id or not is_nil(v.visited_at) or d.id in subquery(shared),
        where: is_nil(v.hidden) or not v.hidden,
        order_by: [desc: coalesce(v.visited_at, d.updated_at)]
      )
      |> Sharing.visible(user)
    end
  end

  defp query(ids, _view) do
    # In the order of `ids`
    position = Jason.encode!(ids)

    from(d in Documents,
      as: :document,
      left_join: o in User,
      as: :owner,
      on: o.id == d.owner_id,
      join: position in fragment("json_each(?)", ^position),
      on: position.value == d.id,
      order_by: position.key
    )
    |> Sharing.visible(nil)
  end

  # Leaves out documents that someone opened and left again without writing anything.
  defp without_unused(query) do
    edits = from o in "operations", where: o.document_id == parent_as(:document).id, select: 1

    members =
      from m in DocumentMember, where: m.document_id == parent_as(:document).id, select: 1

    where(
      query,
      [document: d],
      fragment("trim(?) != ''", d.title) or fragment("trim(?, char(10, 32)) != ''", d.content) or
        exists(edits) or exists(members)
    )
  end

  defp search(query, words) do
    Enum.reduce(words, query, fn word, query ->
      # LIKE only ignores the case of ASCII letters.
      found =
        for word <- Enum.uniq([word, String.downcase(word), String.upcase(word)]),
            pattern = "%" <> String.replace(word, ~r/[\\%_]/, "\\\\\\0") <> "%",
            reduce: dynamic(false) do
          found ->
            dynamic(
              [document: d],
              ^found or fragment("? LIKE ? ESCAPE '\\'", d.title, ^pattern) or
                fragment("? LIKE ? ESCAPE '\\'", d.content, ^pattern)
            )
        end

      where(query, ^found)
    end)
  end

  defp with_content(query, []), do: query

  defp with_content(query, _words),
    do: select_merge(query, [document: d], %{content: d.content})

  defp entry(document, viewer, words) do
    preview =
      if document.preview,
        do: Jason.decode!(document.preview),
        else: Markdown.plain(document.text)

    document
    |> Map.take([:id, :kind, :updated_at, :owner])
    |> Map.merge(%{
      title: title(document),
      owned?: is_struct(viewer, User) and document.owner_id == viewer.id,
      preview: preview,
      found: if(words != [], do: found(document.content, words))
    })
  end

  defp title(%{kind: "design"} = document), do: Documents.display_title(document)
  defp title(document), do: Documents.display_title(document.title, document.text)

  # The text around the first match, as pieces that say whether they match.
  defp found(content, words) do
    words = words |> Enum.map_join("|", &Regex.escape/1) |> Regex.compile!("iu")

    with [{start, _length}] <- Regex.run(words, content, return: :index) do
      <<before::binary-size(^start), rest::binary>> = content
      # Starts at a whole word.
      start = before |> String.slice(-@context_before..-1//1) |> String.replace(~r/\A\S*\s+/u, "")
      text = String.slice(start <> rest, 0, @context_before + @context_after)

      words
      |> Regex.split(String.replace(text, ~r/\s+/u, " "), include_captures: true)
      |> Enum.with_index(fn piece, index -> {piece, rem(index, 2) == 1} end)
    end
  end
end
