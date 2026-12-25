defmodule GoogleDocsClone.Accounts.User do
  use Ecto.Schema

  schema "users" do
    # Unlike the email address, this never changes.
    field :google_id, :string
    field :email, :string
    field :name, :string

    timestamps(type: :utc_datetime)
  end
end
