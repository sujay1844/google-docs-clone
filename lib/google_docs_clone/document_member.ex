defmodule GoogleDocsClone.DocumentMember do
  @moduledoc "Someone a document is shared with, who may not have an account yet."

  use Ecto.Schema

  @primary_key false
  schema "document_members" do
    field :document_id, :string, primary_key: true
    field :email, :string, primary_key: true
    field :role, :string

    timestamps(type: :utc_datetime)
  end
end
