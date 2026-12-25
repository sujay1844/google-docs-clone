defmodule GoogleDocsCloneWeb.UserAuth do
  use GoogleDocsCloneWeb, :verified_routes

  import Plug.Conn
  import Phoenix.Controller

  alias GoogleDocsClone.{Accounts, Documents, DocumentVisit}
  alias GoogleDocsCloneWeb.Endpoint

  @doc "Logs the user in, back at the document they came from, and adds the documents opened in this browser to their list. Those made in it become theirs."
  def log_in_user(conn, user) do
    documents = conn |> get_session(:recent_documents, []) |> Documents.existing()
    DocumentVisit.record(user, documents)
    conn |> get_session(:created_documents, []) |> Documents.claim(user)
    document = get_session(conn, :log_in_for_document)

    conn
    |> renew_session()
    |> put_session(:user_token, Accounts.create_session_token(user))
    |> redirect(to: if(document, do: ~p"/document/#{document}", else: ~p"/"))
  end

  def log_out_user(conn) do
    if user = conn.assigns.current_user do
      conn |> get_session(:user_token) |> Accounts.delete_session_token()
      # Open documents reconnect, and then no longer as this user.
      Endpoint.broadcast(socket_id(user), "disconnect", %{})
    end

    conn
    |> renew_session()
    # Documents are kept in the browser for working offline.
    |> put_resp_header("clear-site-data", ~s("storage"))
    |> redirect(to: ~p"/")
  end

  def fetch_current_user(conn, _opts) do
    assign(conn, :current_user, user_from_session(get_session(conn)))
  end

  def redirect_if_logged_in(%{assigns: %{current_user: nil}} = conn, _opts), do: conn
  def redirect_if_logged_in(conn, _opts), do: conn |> redirect(to: ~p"/") |> halt()

  def user_from_session(%{"user_token" => token}), do: Accounts.get_user_by_session_token(token)
  def user_from_session(_session), do: nil

  def socket_id(user), do: "users_socket:#{user.id}"

  # A new session on every login and logout prevents session fixation.
  defp renew_session(conn) do
    delete_csrf_token()
    conn |> configure_session(renew: true) |> clear_session()
  end
end
