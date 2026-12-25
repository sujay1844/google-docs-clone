defmodule GoogleDocsCloneWeb.PageController do
  use GoogleDocsCloneWeb, :controller

  alias GoogleDocsClone.Library
  alias GoogleDocsCloneWeb.GoogleLogin

  @views ~w(owned shared trash)

  def home(conn, params) do
    user = conn.assigns.current_user
    view = if user && params["view"] in @views, do: params["view"]
    search = if is_binary(params["q"]), do: search_for(params["q"]), else: ""
    viewer = user || get_session(conn, :recent_documents, [])

    conn
    # Otherwise the back button shows the list as it was before opening a document.
    |> put_resp_header("cache-control", "no-store")
    |> render(:home,
      list: Library.list(viewer, view, search),
      view: view,
      search: search,
      import_failed?: params["import"] == "failed",
      google_login: GoogleLogin.enabled?()
    )
  end

  # Searching for a long text is slow.
  defp search_for(text), do: text |> String.slice(0, 200) |> String.trim()

  def ping(conn, _params) do
    json(conn, %{message: "pong"})
  end
end
