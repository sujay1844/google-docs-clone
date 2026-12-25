defmodule GoogleDocsClone.Accounts.UserToken do
  @moduledoc """
  A logged-in session. Keeping these in the database, and only a token in the
  cookie, lets us end a session on the server.
  """

  use Ecto.Schema

  schema "users_tokens" do
    field :token, :binary, redact: true
    belongs_to :user, GoogleDocsClone.Accounts.User

    timestamps(type: :utc_datetime, updated_at: false)
  end
end
