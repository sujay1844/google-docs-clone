defmodule GoogleDocsClone.Accounts do
  import Ecto.Query

  alias GoogleDocsClone.Repo
  alias GoogleDocsClone.Accounts.{User, UserToken}

  @session_validity_in_days 60

  @doc "Whether this Google account can log in without an invite code."
  def can_log_in?(%{google_id: google_id}) do
    invite_code() == nil or Repo.exists?(from u in User, where: u.google_id == ^google_id)
  end

  def valid_invite_code?(code), do: Plug.Crypto.secure_compare(code, invite_code() || "")

  @doc "Creates the user, or updates their name and email to what they are at Google now."
  def save_user(profile) do
    User
    |> struct!(profile)
    |> Repo.insert!(
      on_conflict: {:replace, [:email, :name, :updated_at]},
      conflict_target: :google_id,
      returning: true
    )
  end

  def create_session_token(user) do
    token = :crypto.strong_rand_bytes(32)
    Repo.insert!(%UserToken{token: token, user_id: user.id})
    token
  end

  def get_user_by_session_token(token) do
    Repo.one(
      from t in UserToken,
        join: u in assoc(t, :user),
        where: t.token == ^token and t.inserted_at > ago(@session_validity_in_days, "day"),
        select: u
    )
  end

  def delete_session_token(token) do
    Repo.delete_all(from t in UserToken, where: t.token == ^token)
    :ok
  end

  # The code new people need, or nil when anyone with a Google account can log in.
  defp invite_code, do: Application.get_env(:google_docs_clone, :invite_code)
end
