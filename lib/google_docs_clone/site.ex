defmodule GoogleDocsClone.Site do
  @moduledoc """
  A design that was published as a website. It stays the way it was when someone last
  published it, whatever happens to the design since then.
  """

  use Ecto.Schema
  import Ecto.Query

  alias GoogleDocsClone.{Documents, DocumentServer, Repo}
  alias GoogleDocsClone.Design.Tree

  @primary_key {:document_id, :string, autogenerate: false}
  schema "sites" do
    field :slug, :string
    field :title, :string
    field :design, :string
    field :revision, :integer

    timestamps(type: :utc_datetime)
  end

  def get(document_id), do: Repo.get(__MODULE__, document_id)

  @doc "Publishes the design as it is now. Its address stays the same when it already has one."
  def publish(document_id) do
    {:ok, %{delta: design} = document} = DocumentServer.snapshot(document_id)
    title = Documents.display_title(document)

    if pages(design) == [] do
      {:error, "There's no page to publish yet"}
    else
      site = %__MODULE__{
        document_id: document_id,
        slug: "#{slug(title)}-#{random()}",
        title: title,
        design: Jason.encode!(design),
        revision: document.revision
      }

      Repo.insert!(site,
        on_conflict: {:replace, [:title, :design, :revision, :updated_at]},
        conflict_target: :document_id
      )

      {:ok, get(document_id)}
    end
  end

  def unpublish(document_id),
    do: Repo.delete_all(from s in __MODULE__, where: s.document_id == ^document_id)

  @doc "A page of a website and its design, or nil. `path` is empty for the first page."
  def find_page(slug, path) do
    query =
      from s in __MODULE__,
        join: d in Documents,
        on: d.id == s.document_id,
        where: s.slug == ^slug and is_nil(d.trashed_at)

    with %{} = site <- Repo.one(query),
         pages = site.design |> Jason.decode!() |> pages(),
         {_path, page} <- List.keyfind(pages, path, 0) do
      %{
        title: site.title,
        slug: slug,
        page: page,
        paths: Map.new(pages, fn {path, page} -> {page.id, path} end)
      }
    end
  end

  @doc "The pages of a design, as `{path, page}`. Their paths come from their names."
  def pages(design) do
    {pages, _} =
      design
      |> Tree.pages()
      |> Enum.map_reduce([], fn page, used ->
        path = if used == [], do: "", else: free_path(slug(page.layer["name"] || ""), used)
        {{path, page}, [path | used]}
      end)

    pages
  end

  defp free_path(path, used) do
    [path]
    |> Stream.concat(Stream.map(Stream.iterate(2, &(&1 + 1)), &"#{path}-#{&1}"))
    |> Enum.find(&(&1 not in used))
  end

  defp slug(name) do
    name
    |> String.normalize(:nfd)
    |> String.downcase()
    |> String.replace(~r/[^\p{L}\p{N}\s_-]/u, "")
    |> String.replace(~r/[\s_-]+/, "-")
    |> String.trim("-")
    |> String.slice(0, 50)
    |> then(&if &1 == "", do: "page", else: &1)
  end

  # So that nobody can take a name that others would trust.
  defp random, do: 5 |> :crypto.strong_rand_bytes() |> Base.encode32(case: :lower, padding: false)
end
