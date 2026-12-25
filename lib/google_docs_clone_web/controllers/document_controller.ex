defmodule GoogleDocsCloneWeb.DocumentController do
  use GoogleDocsCloneWeb, :controller

  alias GoogleDocsClone.{Documents, DocumentServer, DocumentVisit, Export, Image}
  alias GoogleDocsClone.{Markdown, Sharing, Templates}
  alias GoogleDocsClone.Design.Starters
  alias GoogleDocsCloneWeb.GoogleLogin

  # Without an account, the list lives in the session cookie, which browsers limit to 4 KB.
  @max_recent 40
  @max_recent_id_bytes 40
  @max_created 20
  @max_import_bytes 1_000_000

  def create(conn, %{"from" => id}) do
    user = conn.assigns.current_user

    if Sharing.role(id, user),
      do: open_new(conn, Documents.copy(id, user)),
      else: no_access(conn, id)
  end

  def create(conn, %{"file" => %Plug.Upload{path: path, filename: name}}) do
    with %{size: size} when size <= @max_import_bytes <- File.stat!(path),
         text = File.read!(path),
         true <- String.valid?(text) and not String.contains?(text, "\0") do
      extension = Path.extname(name)
      convert = if extension == ".txt", do: &Markdown.plain/1, else: &Markdown.to_delta/1
      title = Path.basename(name, extension)
      open_new(conn, Documents.create(conn.assigns.current_user, title, convert.(text)))
    else
      _ -> redirect(conn, to: ~p"/?import=failed")
    end
  end

  def create(conn, %{"design" => name}) do
    %{title: title, design: design} = Starters.get(name)
    open_new(conn, Documents.create(conn.assigns.current_user, title, design, "design"))
  end

  def create(conn, params) do
    template = Templates.get(params["template"]) || %{title: "", delta: Markdown.plain("")}
    open_new(conn, Documents.create(conn.assigns.current_user, template.title, template.delta))
  end

  defp open_new(conn, document),
    do: conn |> remember_created(document) |> redirect(to: ~p"/document/#{document}")

  # Someone who logs in later gets these, see user_auth.ex.
  defp remember_created(%{assigns: %{current_user: nil}} = conn, document) do
    created = get_session(conn, :created_documents, [])
    put_session(conn, :created_documents, Enum.take([document.id | created], @max_created))
  end

  defp remember_created(conn, _document), do: conn

  def show(conn, %{"id" => id}) do
    case Sharing.role(id, conn.assigns.current_user) do
      nil -> no_access(conn, id)
      role -> show(conn, id, role)
    end
  end

  def history(conn, %{"id" => id}) do
    if can_edit?(conn, id) do
      {:ok, document} = DocumentServer.snapshot(id)
      title = Documents.display_title(document)

      render(conn, if(document.kind == "design", do: :design_history, else: :history),
        page_title: "History of #{title}",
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

      conn
      |> put_flash(:info, "Went back to an older version. The newer one is still in the history.")
      |> redirect(to: ~p"/document/#{id}")
    else
      no_access(conn, id)
    end
  end

  def export(conn, %{"id" => id, "format" => format}) do
    with role when role != nil <- Sharing.role(id, conn.assigns.current_user),
         {:ok, %{kind: "document", delta: delta} = document} <- DocumentServer.snapshot(id),
         title = Documents.display_title(document),
         %{} = file <- Export.file(title, delta, format, Image.in_document(delta)) do
      content = {:binary, IO.iodata_to_binary(file.content)}
      send_download(conn, content, filename: file.name, content_type: file.type)
    else
      _ -> no_access(conn, id)
    end
  end

  def trash(conn, %{"id" => id}) do
    as_owner(conn, id, fn ->
      Documents.trash(id)
      conn |> put_flash(:trashed, id) |> redirect(to: ~p"/")
    end)
  end

  def restore_from_trash(conn, %{"id" => id}) do
    as_owner(conn, id, fn ->
      Documents.restore(id)
      redirect(conn, to: ~p"/")
    end)
  end

  def delete(conn, %{"id" => id}) do
    as_owner(conn, id, fn ->
      Documents.delete(id)
      redirect(conn, to: ~p"/?view=trash")
    end)
  end

  # Takes a document off this person's list.
  def forget(%{assigns: %{current_user: nil}} = conn, %{"id" => id}) do
    recent = conn |> get_session(:recent_documents, []) |> List.delete(id)
    conn |> put_session(:recent_documents, recent) |> redirect(to: ~p"/")
  end

  def forget(conn, %{"id" => id}) do
    user = conn.assigns.current_user
    if Sharing.role(id, user), do: DocumentVisit.hide(user, id)
    redirect(conn, to: ~p"/")
  end

  defp as_owner(conn, id, action),
    do:
      if(Sharing.owner?(id, conn.assigns.current_user), do: action.(), else: no_access(conn, id))

  defp can_edit?(conn, id),
    do: id |> Sharing.role(conn.assigns.current_user) |> Sharing.can_edit?()

  # Doesn't tell whether the document exists.
  defp no_access(conn, id) do
    conn
    |> put_status(404)
    |> render(:no_access, page_title: "No access", id: id, google_login: GoogleLogin.enabled?())
  end

  defp show(conn, id, role) do
    {:ok, %{kind: kind, title: title, delta: delta, revision: revision} = document} =
      DocumentServer.snapshot(id)

    %{link_role: link_role} = Sharing.settings(id)

    conn
    |> remember(id)
    |> assign(:id, id)
    |> assign(:role, role)
    |> assign(:link_role, link_role)
    |> assign(:title, title)
    |> assign(:page_title, Documents.display_title(document))
    |> assign(:delta, delta |> Jason.encode!() |> Base.encode64())
    |> assign(:revision, revision)
    |> assign(:can_publish?, Sharing.can_publish?(role, GoogleLogin.enabled?()))
    |> render(if kind == "design", do: :design, else: :document)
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
