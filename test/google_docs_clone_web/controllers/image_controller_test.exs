defmodule GoogleDocsCloneWeb.ImageControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  alias GoogleDocsClone.{Accounts, Delta, Documents, DocumentServer, Image, Repo, Sharing}

  @png <<0x89, "PNG\r\n", 0x1A, "\n", 1, 2, 3>>

  setup do
    path = Path.join(System.tmp_dir!(), "image-#{System.unique_integer([:positive])}")
    on_exit(fn -> File.rm(path) end)
    ann = Accounts.save_user(%{google_id: "ann", email: "ann@example.com", name: "Ann"})
    %{ann: ann, path: path}
  end

  defp upload(conn, id, path, data, size \\ %{width: "20", height: "10"}) do
    File.write!(path, data)
    image = %Plug.Upload{path: path, filename: "a.png", content_type: "text/html"}
    post(conn, ~p"/document/#{id}/images", Map.put(size, :image, image))
  end

  defp log_in(conn, user),
    do: init_test_session(conn, user_token: Accounts.create_session_token(user))

  test "people who can edit can add pictures", %{conn: conn, ann: ann, path: path} do
    %{id: id} = Documents.create(ann)
    assert %{"error" => "You can't" <> _} = conn |> upload(id, path, @png) |> json_response(404)
    :ok = Sharing.set_link_role(id, "commenter")
    assert conn |> upload(id, path, @png) |> json_response(404)

    assert %{"url" => url} = conn |> log_in(ann) |> upload(id, path, @png) |> json_response(200)
    shown = get(conn, url)
    assert response(shown, 200) == @png
    assert get_resp_header(shown, "content-type") == ["image/png"]
    assert get_resp_header(shown, "x-content-type-options") == ["nosniff"]
    assert ["default-src 'none'; sandbox"] = get_resp_header(shown, "content-security-policy")
    assert conn |> get(~p"/images/missing") |> response(404)
  end

  test "only pictures of a reasonable size are kept", %{conn: conn, path: path} do
    %{id: id} = Documents.create(nil)
    error = &(conn |> upload(id, path, &1, &2) |> json_response(422) |> Map.fetch!("error"))
    size = %{width: "20", height: "10"}

    assert error.("<svg onload=alert(1)>", size) =~ "Only PNG"
    assert error.("<html>", size) =~ "Only PNG"
    assert error.(@png <> String.duplicate("a", 5_000_000), size) =~ "5 MB"
    assert error.(@png, %{width: "0", height: "10"}) =~ "too large"
    assert error.(@png, %{width: "a", height: "10"}) =~ "can't be read"
    assert error.(@png, %{}) =~ "can't be read"
    refute Repo.exists?(Image)
  end

  test "a document has room for 25 MB of pictures" do
    %{id: id} = Documents.create(nil)
    large = @png <> String.duplicate("a", 4_999_000)
    for _ <- 1..5, do: assert({:ok, _} = Image.create(id, nil, large, {1, 1}))
    assert {:error, "This document has no room" <> _} = Image.create(id, nil, large, {1, 1})
    assert {:ok, _} = Image.create(Documents.create(nil).id, nil, large, {1, 1})

    # A picture from elsewhere can make it more.
    {:ok, other} = Image.create(Documents.create(nil).id, nil, large, {1, 1})
    paths = for %{id: id} <- Repo.all(Image), do: "/images/" <> id
    images = for path <- [other | paths], do: %{"insert" => %{"image" => path}}
    assert images |> Delta.wrap() |> Image.in_document() |> map_size() == 5
  end

  test "pictures are deleted with their document, unless a copy has them", %{ann: ann} do
    original = Documents.create(ann)
    {:ok, shared} = Image.create(original.id, ann, @png, {1, 1})
    {:ok, unused} = Image.create(original.id, ann, @png, {1, 1})
    images = Delta.wrap([%{"insert" => %{"image" => shared}}, %{"insert" => "\n"}])
    copy = Documents.create(ann, "Copy", images)
    assert %{^shared => %Image{}} = Image.in_document(images)

    Documents.trash(original.id)
    Documents.delete(original.id)
    assert Image.get(Path.basename(shared))
    refute Image.get(Path.basename(unused))

    Documents.trash(copy.id)
    Documents.delete(copy.id)
    refute Image.get(Path.basename(shared))
  end

  test "pictures stay for the history of another document" do
    [first, second] = for _ <- 1..2, do: Documents.create(nil)
    {:ok, path} = Image.create(first.id, nil, @png, {1, 1})
    add = %{"ops" => [%{"insert" => %{"image" => path}}]}
    :ok = DocumentServer.apply_delta(second.id, "add", add, 0)
    :ok = DocumentServer.apply_delta(second.id, "remove", %{"ops" => [%{"delete" => 1}]}, 1)

    Documents.trash(first.id)
    Documents.delete(first.id)
    assert Image.get(Path.basename(path)).document_id == second.id
  end
end
