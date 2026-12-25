defmodule GoogleDocsCloneWeb.DocumentController do
  use GoogleDocsCloneWeb, :controller
  alias GoogleDocsClone.{Documents, DocumentServer, DocumentVisit, Sharing}
  alias GoogleDocsCloneWeb.GoogleLogin

  # Without an account, the list lives in the session cookie, which browsers limit to 4 KB.
  @max_recent 50
  @max_recent_id_bytes 40

  def create(conn, _params) do
    redirect(conn, to: ~p"/document/#{Documents.create(conn.assigns.current_user)}")
  end

  def show(conn, %{"id" => id}) do
    case Sharing.role(id, conn.assigns.current_user) do
      nil -> no_access(conn, id)
      role -> show(conn, id, role)
    end
  end

  # Doesn't tell whether the document exists.
  defp no_access(conn, id) do
    conn
    |> put_status(404)
    |> render(:no_access, page_title: "No access", id: id, google_login: GoogleLogin.enabled?())
  end

  defp show(conn, id, role) do
    {:ok, %{title: title, delta: delta, revision: revision}} = DocumentServer.snapshot(id)
    %{link_role: link_role} = Sharing.settings(id)

    conn
    |> remember(id)
    |> assign(:id, id)
    |> assign(:role, role)
    |> assign(:link_role, link_role)
    |> assign(:title, title)
    |> assign(:page_title, Documents.display_title(title))
    |> assign(:delta, delta |> Jason.encode!() |> Base.encode64())
    |> assign(:revision, revision)
    |> render(:document)
  end

  defp remember(%{assigns: %{current_user: %{} = user}} = conn, id) do
    DocumentVisit.record(user, [id])
    conn
  end

  defp remember(conn, id) when byte_size(id) > @max_recent_id_bytes, do: conn

  defp remember(conn, id) do
    others = conn |> get_session(:recent_documents, []) |> List.delete(id)
    put_session(conn, :recent_documents, Enum.take([id | others], @max_recent))
  end
end
