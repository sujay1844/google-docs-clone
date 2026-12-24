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

  def history(conn, %{"id" => id}) do
    if can_edit?(conn, id) do
      {:ok, %{title: title}} = DocumentServer.snapshot(id)

      render(conn, :history,
        page_title: "History of #{Documents.display_title(title)}",
        id: id,
        title: title,
        history: DocumentServer.history(id)
      )
    else
      no_access(conn, id)
    end
  end

  # `name` is only for people who aren't logged in.
  def restore(conn, %{"id" => id, "revision" => revision, "name" => name}) do
    if can_edit?(conn, id) do
      user = conn.assigns.current_user

      author =
        if user,
          do: %{user_id: user.id, name: user.name},
          else: %{name: String.slice(name, 0, 40)}

      :ok = DocumentServer.restore(id, String.to_integer(revision), author)
      redirect(conn, to: ~p"/document/#{id}")
    else
      no_access(conn, id)
    end
  end

  defp can_edit?(conn, id),
    do: id |> Sharing.role(conn.assigns.current_user) |> Sharing.can_edit?()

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
