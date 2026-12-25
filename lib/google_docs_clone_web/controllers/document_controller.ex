defmodule GoogleDocsCloneWeb.DocumentController do
  use GoogleDocsCloneWeb, :controller
  alias GoogleDocsClone.{Documents, DocumentServer, DocumentVisit}

  # Without an account, the list lives in the session cookie, which browsers limit to 4 KB.
  @max_recent 50
  @max_recent_id_bytes 40

  def create(conn, _params) do
    redirect(conn, to: ~p"/document/#{generate_random_string(10)}")
  end

  def show(conn, %{"id" => id}) do
    {:ok, %{title: title, delta: delta, revision: revision}} = DocumentServer.snapshot(id)

    conn
    |> remember(id)
    |> assign(:id, id)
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

  defp generate_random_string(length) do
    chars = ~c"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    for _ <- 1..length, into: "", do: <<Enum.random(chars)>>
  end
end
