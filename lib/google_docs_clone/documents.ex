defmodule GoogleDocsClone.Documents do
  use Ecto.Schema
  import Ecto.Changeset
  import Ecto.Query

  alias GoogleDocsClone.Repo

  @primary_key {:id, :string, autogenerate: false}
  @derive {Phoenix.Param, key: :id}

  schema "documents" do
    field :title, :string, default: ""
    field :content, :string, default: ""
    field :revision, :integer, default: 0

    timestamps(type: :utc_datetime)
  end

  def changeset(document, params \\ %{}) do
    document
    |> cast(params, [:content, :revision])
    |> validate_required([:content, :revision])
  end

  @doc "The documents with these ids, in the same order and without their content."
  def list(ids) do
    documents =
      from(d in __MODULE__, where: d.id in ^ids, select: struct(d, [:id, :title, :updated_at]))
      |> Repo.all()
      |> Map.new(&{&1.id, &1})

    for id <- ids, document = documents[id], do: document
  end

  def display_title(title) do
    if String.trim(title) == "", do: "Untitled document", else: title
  end
end
