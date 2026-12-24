defmodule GoogleDocsClone.Operations do
  use Ecto.Schema
  import Ecto.Changeset

  schema "operations" do
    belongs_to :document, GoogleDocsClone.Documents, type: :string

    field :revision, :integer
    field :delta, :string
    field :op_id, :string
    # Who made the edit. The user is empty when they weren't logged in.
    field :user_id, :id
    field :author, :string

    timestamps(type: :utc_datetime)
  end

  def changeset(operation, params \\ %{}) do
    operation
    |> cast(params, [:document_id, :revision, :delta, :op_id, :user_id, :author])
    |> validate_required([:document_id, :revision, :delta])
    |> foreign_key_constraint(:document_id)
    |> unique_constraint([:document_id, :revision])
    |> unique_constraint([:document_id, :op_id])
  end
end
