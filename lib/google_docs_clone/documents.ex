defmodule GoogleDocsClone.Documents do
  use Ecto.Schema
  import Ecto.Query

  alias GoogleDocsClone.{
    Delta,
    Design,
    DocumentServer,
    Export,
    Image,
    Markdown,
    Operations,
    Repo,
    Sharing
  }

  alias GoogleDocsCloneWeb.Endpoint

  @max_first_line 80

  @primary_key {:id, :string, autogenerate: false}
  @derive {Phoenix.Param, key: :id}

  schema "documents" do
    # "document" or "design". They have the same fields, but what `delta`, `base` and
    # `preview` have in them depends on the kind, see `type/1`.
    field :kind, :string, default: "document"
    field :title, :string, default: ""
    # Rich text as a JSON delta. Empty for documents from before rich text, until they're opened.
    field :delta, :string
    # The text of the document, or Markdown for documents from before rich text.
    field :content, :string, default: ""
    field :revision, :integer, default: 0
    # Where the document's history starts. The operations after `base_revision` lead to `delta`.
    field :base, :string
    field :base_revision, :integer, default: 0
    # Documents made without an account have no owner.
    field :owner_id, :id
    # What everyone who has the link can do, or nil when it takes more than the link.
    field :link_role, :string
    # The start of `delta`, for the home page.
    field :preview, :string
    # Nobody can open documents in the trash. Only the owner still sees them there.
    field :trashed_at, :utc_datetime

    timestamps(type: :utc_datetime)
  end

  @doc "Creates a document. It's private, unless nobody owns it."
  def create(user, title \\ "", delta \\ Markdown.plain(""), kind \\ "document") do
    json = Jason.encode!(delta)

    Repo.insert!(%__MODULE__{
      id: Base.url_encode64(:crypto.strong_rand_bytes(16), padding: false),
      kind: kind,
      title: String.slice(title, 0, 200),
      delta: json,
      base: json,
      content: type(kind).text(delta),
      preview: preview(kind, delta),
      owner_id: user && user.id,
      link_role: if(user, do: nil, else: "editor")
    })
  end

  def copy(id, user) do
    {:ok, %{delta: delta, kind: kind} = document} = DocumentServer.snapshot(id)
    create(user, "Copy of #{display_title(document)}", delta, kind)
  end

  @doc "The module for the contents of a document and for the changes to them."
  def type("design"), do: Design
  def type("document"), do: Delta

  def preview("design", design), do: design |> Design.preview() |> Jason.encode!()
  def preview("document", delta), do: delta |> Export.preview() |> Jason.encode!()

  @doc "Closes a document for everyone until its owner restores it."
  def trash(id), do: set_trashed_at(id, DateTime.utc_now(:second))

  def restore(id), do: set_trashed_at(id, nil)

  defp set_trashed_at(id, time) do
    Repo.update_all(from(d in __MODULE__, where: d.id == ^id), set: [trashed_at: time])
    Endpoint.broadcast("document:" <> id, "access_changed", %{})
    :ok
  end

  @doc "Deletes a document that is in the trash, with its history and comments, for good."
  def delete(id) do
    trashed = from d in __MODULE__, where: d.id == ^id and not is_nil(d.trashed_at)

    if Repo.exists?(trashed) do
      DocumentServer.stop(id)

      # This takes a while, and nobody can save during the transaction.
      images = Image.other_documents(id)

      Repo.transaction(
        fn ->
          Enum.each(images, fn {image, other} -> Image.move(image, other) end)
          Repo.delete_all(from o in Operations, where: o.document_id == ^id)
          Repo.delete_all(trashed)
        end,
        mode: :immediate
      )
    end

    :ok
  end

  @doc "Those of these ids that belong to documents anyone can open, in the same order."
  def existing(ids) do
    found =
      from(d in __MODULE__, where: d.id in ^ids, select: d.id)
      |> Sharing.visible(nil)
      |> Repo.all()

    Enum.filter(ids, &(&1 in found))
  end

  @doc "Gives documents that someone made before logging in to them. Who can open them stays the same."
  def claim(ids, user) do
    Repo.update_all(from(d in __MODULE__, where: d.id in ^ids and is_nil(d.owner_id)),
      set: [owner_id: user.id]
    )

    :ok
  end

  def display_title(%{title: title, kind: "design"}),
    do: if(String.trim(title) == "", do: "Untitled design", else: title)

  def display_title(%{title: title, delta: delta}), do: display_title(title, Delta.text(delta))

  @doc "A document without a title goes by its first line, see document.js."
  def display_title(title, text \\ "") do
    first_line = Regex.run(~r/\S.*/u, text)

    cond do
      String.trim(title) != "" -> title
      first_line -> first_line |> hd() |> String.slice(0, @max_first_line) |> String.trim()
      true -> "Untitled document"
    end
  end
end
