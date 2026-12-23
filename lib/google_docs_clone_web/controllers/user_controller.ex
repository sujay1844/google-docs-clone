defmodule GoogleDocsCloneWeb.UserController do
  use GoogleDocsCloneWeb, :controller

  alias GoogleDocsClone.Accounts
  alias GoogleDocsClone.Accounts.User
  alias GoogleDocsCloneWeb.UserAuth

  def new(conn, _params) do
    render_sign_up(conn, Ecto.Changeset.change(%User{}))
  end

  def create(conn, %{"user" => params}) do
    case Accounts.register_user(params) do
      {:ok, user} -> UserAuth.log_in_user(conn, user)
      {:error, changeset} -> conn |> put_status(422) |> render_sign_up(changeset)
    end
  end

  def log_in_form(conn, _params) do
    render(conn, :log_in, page_title: "Log in", email: nil, error: nil)
  end

  def log_in(conn, %{"user" => %{"email" => email, "password" => password}}) do
    if user = Accounts.get_user_by_email_and_password(email, password) do
      UserAuth.log_in_user(conn, user)
    else
      conn
      |> put_status(422)
      |> render(:log_in, page_title: "Log in", email: email, error: "Wrong email or password")
    end
  end

  def log_out(conn, _params), do: UserAuth.log_out_user(conn)

  defp render_sign_up(conn, changeset) do
    render(conn, :sign_up,
      page_title: "Sign up",
      changeset: changeset,
      invite_required: Accounts.invite_code() != nil
    )
  end
end
