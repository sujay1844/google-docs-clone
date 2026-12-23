defmodule GoogleDocsClone.Accounts do
  import Ecto.Query

  alias GoogleDocsClone.Repo
  alias GoogleDocsClone.Accounts.{User, UserToken}

  @session_validity_in_days 60

  def register_user(attrs) do
    %User{} |> User.registration_changeset(attrs, invite_code()) |> Repo.insert()
  end

  @doc "The code people need to sign up, or nil when anyone can."
  def invite_code, do: Application.get_env(:google_docs_clone, :invite_code)

  def get_user_by_email_and_password(email, password)
      when is_binary(email) and is_binary(password) do
    user = Repo.get_by(User, email: email)
    if User.valid_password?(user, password), do: user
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

  @doc "Replaces the password with a random one, and logs the user out everywhere."
  def reset_password(email) do
    if user = Repo.get_by(User, email: email) do
      password = Base.url_encode64(:crypto.strong_rand_bytes(12))

      {:ok, _} =
        Repo.transaction(fn ->
          user |> User.password_changeset(%{password: password}) |> Repo.update!()
          Repo.delete_all(from t in UserToken, where: t.user_id == ^user.id)
        end)

      {:ok, password}
    else
      {:error, :not_found}
    end
  end
end
