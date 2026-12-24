defmodule GoogleDocsCloneWeb.ImageController do
  use GoogleDocsCloneWeb, :controller

  alias GoogleDocsClone.{Image, Sharing}

  def create(conn, %{"id" => id, "image" => %Plug.Upload{path: path}} = params) do
    user = conn.assigns.current_user

    with {:access, true} <- {:access, id |> Sharing.role(user) |> Sharing.can_edit?()},
         {width, ""} <- Integer.parse(params["width"] || ""),
         {height, ""} <- Integer.parse(params["height"] || ""),
         {:ok, url} <- Image.create(id, user, File.read!(path), {width, height}) do
      json(conn, %{url: url})
    else
      {:access, false} -> refuse(conn, 404, "You can't edit this document")
      {:error, reason} -> refuse(conn, 422, reason)
      _ -> refuse(conn, 422, "That picture can't be read")
    end
  end

  def show(conn, %{"id" => id}) do
    if image = Image.get(id) do
      conn
      |> put_resp_content_type(image.content_type, nil)
      |> put_resp_header("cache-control", "private, max-age=31536000, immutable")
      |> put_resp_header("content-security-policy", "default-src 'none'; sandbox")
      |> send_resp(200, image.data)
    else
      send_resp(conn, 404, "")
    end
  end

  defp refuse(conn, status, reason), do: conn |> put_status(status) |> json(%{error: reason})
end
