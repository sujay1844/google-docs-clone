defmodule GoogleDocsCloneWeb.PageController do
  use GoogleDocsCloneWeb, :controller

  alias GoogleDocsClone.{Documents, DocumentVisit}
  alias GoogleDocsCloneWeb.GoogleLogin

  def home(conn, _params) do
    documents =
      if user = conn.assigns.current_user,
        do: DocumentVisit.documents(user),
        else: conn |> get_session(:recent_documents, []) |> Documents.list()

    conn
    # Otherwise the back button shows the list as it was before opening a document.
    |> put_resp_header("cache-control", "no-store")
    |> render(:home, documents: documents, google_login: GoogleLogin.enabled?())
  end

  def ping(conn, _params) do
    json(conn, %{message: "pong"})
  end
end
