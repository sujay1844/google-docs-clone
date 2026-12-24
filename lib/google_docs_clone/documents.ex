defmodule GoogleDocsClone.Documents do
  use Ecto.Schema
  import Ecto.Query

  alias GoogleDocsClone.{Markdown, Repo, Sharing}

  @primary_key {:id, :string, autogenerate: false}
  @derive {Phoenix.Param, key: :id}

  schema "documents" do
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

    timestamps(type: :utc_datetime)
  end

  @doc "Creates an empty document. It's private, unless nobody owns it."
  def create(user) do
    empty = "" |> Markdown.plain() |> Jason.encode!()

    Repo.insert!(%__MODULE__{
      id: Base.url_encode64(:crypto.strong_rand_bytes(16), padding: false),
      delta: empty,
      base: empty,
      content: "\n",
      owner_id: user && user.id,
      link_role: if(user, do: nil, else: "editor")
    })
  end

  @doc "The documents with these ids that anyone can open, in the same order and without their content."
  def list(ids) do
    documents =
      from(d in __MODULE__, where: d.id in ^ids, select: struct(d, [:id, :title, :updated_at]))
      |> Sharing.visible(nil)
      |> Repo.all()
      |> Map.new(&{&1.id, &1})

    for id <- ids, document = documents[id], do: document
  end

  def display_title(title) do
    if String.trim(title) == "", do: "Untitled document", else: title
  end
end
