defmodule GoogleDocsCloneWeb.DocumentControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  alias GoogleDocsClone.{Accounts, Comments, Documents, DocumentServer}
  alias GoogleDocsClone.{Markdown, Operations, Repo, Sharing}
  alias GoogleDocsClone.Comments.{Comment, Thread}

  setup do
    ann = Accounts.save_user(%{google_id: "ann", email: "ann@example.com", name: "Ann"})
    %{ann: ann}
  end

  test "documents made while logged in are private", %{conn: conn, ann: ann} do
    created = conn |> log_in(ann) |> post(~p"/document")
    path = redirected_to(created)
    assert path =~ ~r"^/document/[\w-]{22}$"
    assert created |> get(path) |> html_response(200) =~ "Share this document"
    assert conn |> get(path) |> html_response(404)
  end

  test "private and missing documents look the same", %{conn: conn, ann: ann} do
    %{id: id} = Documents.create(ann)
    private = conn |> get(~p"/document/#{id}") |> html_response(404)
    missing = conn |> get(~p"/document/missing") |> html_response(404)

    assert private =~ "You can&#39;t open this document" or
             private =~ "You can't open this document"

    without_token = &Regex.replace(~r/(content|value)="[^"]*"/, &1, "")
    assert without_token.(private) == without_token.(missing)
    refute Repo.get(Documents, "missing")
  end

  test "only the owner's page has the sharing settings", %{conn: conn, ann: ann} do
    %{id: id} = Documents.create(ann)
    :ok = Sharing.set_link_role(id, "viewer")
    assert conn |> log_in(ann) |> get(~p"/document/#{id}") |> html_response(200) =~ "share-form"

    html = conn |> get(~p"/document/#{id}") |> html_response(200)
    refute html =~ "share-form"
    refute html =~ ann.email
    assert html =~ ~s(role: "viewer")
  end

  test "only people who can edit can see and restore older versions", %{conn: conn, ann: ann} do
    %{id: id} = Documents.create(ann)
    insert = %{"ops" => [%{"insert" => "</script><script>alert(1)</script>"}]}
    :ok = DocumentServer.apply_delta(id, "op-1", insert, 0, %{user_id: ann.id, name: "Ann"})

    html = conn |> log_in(ann) |> get(~p"/document/#{id}/history") |> html_response(200)
    assert html =~ "alert(1)"
    refute html =~ "<script>alert"

    for role <- ["viewer", "commenter"] do
      :ok = Sharing.set_link_role(id, role)
      assert conn |> get(~p"/document/#{id}/history") |> html_response(404)
      restore = [revision: "0", name: "Bob"]
      assert conn |> post(~p"/document/#{id}/restore", restore) |> html_response(404)
    end

    assert {:ok, %{revision: 1}} = DocumentServer.snapshot(id)

    conn =
      conn |> log_in(ann) |> post(~p"/document/#{id}/restore", revision: "0", name: "Not Ann")

    assert redirected_to(conn) == ~p"/document/#{id}"
    assert %{operations: [_, %{author: "Ann", user_id: user_id}]} = DocumentServer.history(id)
    assert user_id == ann.id
  end

  test "new documents can start from a template, a file or another document", %{conn: conn} do
    created = fn params ->
      conn |> post(~p"/document", params) |> redirected_to() |> document()
    end

    assert %{title: "Project plan", content: "Project plan\nIn one" <> _} =
             plan = created.(%{template: "plan"})

    assert %{title: "", content: "\n"} = created.(%{template: "nothing"})

    path = Path.join(System.tmp_dir!(), "import-#{System.unique_integer([:positive])}")
    on_exit(fn -> File.rm(path) end)
    File.write!(path, "# Hi\n\n- a\n")
    upload = &%{file: %Plug.Upload{path: path, filename: &1}}
    assert %{title: "Trip", content: "Hi\na\n"} = created.(upload.("Trip.md"))
    assert %{title: "Trip", content: "# Hi\n\n- a\n"} = created.(upload.("Trip.txt"))

    for bad <- [<<255, 254, 0>>, "a\0b", String.duplicate("a", 1_000_001)] do
      File.write!(path, bad)
      assert conn |> post(~p"/document", upload.("a.md")) |> redirected_to() == "/?import=failed"
    end

    copy = created.(%{from: plan.id})
    assert %{title: "Copy of Project plan", revision: 0} = copy
    assert {copy.delta, copy.preview} == {plan.delta, plan.preview}
    refute copy.id == plan.id
  end

  test "only people with access can download or copy a document", %{conn: conn, ann: ann} do
    %{id: id} = Documents.create(ann, "Plan ü", Markdown.to_delta("**Secret**"))

    for format <- ~w(markdown html word),
        do: assert(conn |> get(~p"/document/#{id}/export/#{format}") |> html_response(404))

    assert conn |> post(~p"/document", from: id) |> html_response(404)

    conn = log_in(conn, ann)
    file = get(conn, ~p"/document/#{id}/export/markdown")
    assert response(file, 200) == "**Secret**\n"
    assert [disposition] = get_resp_header(file, "content-disposition")
    assert disposition =~ "attachment" and disposition =~ "Plan%20%C3%BC.md"
    assert conn |> get(~p"/document/#{id}/export/pdf") |> html_response(404)
  end

  test "the owner can trash, restore and delete a document", %{conn: conn, ann: ann} do
    %{id: id} = Documents.create(ann)
    :ok = Sharing.set_link_role(id, "editor")
    insert = %{"ops" => [%{"insert" => "a"}]}
    :ok = DocumentServer.apply_delta(id, "op-1", insert, 0, %{user_id: ann.id, name: "Ann"})

    place = %{revision: 1, position: 0, length: 1}
    {:ok, _} = Comments.start(id, place, %Comment{user_id: ann.id, author: "Ann", body: "Hm"})

    ann_conn = log_in(conn, ann)

    for request <- [&post(&1, ~p"/document/#{id}/trash"), &delete(&1, ~p"/document/#{id}")],
        do: assert(conn |> request.() |> html_response(404))

    # Only what's in the trash can be deleted.
    delete(ann_conn, ~p"/document/#{id}")
    assert ann_conn |> get(~p"/document/#{id}") |> html_response(200)

    assert ann_conn |> post(~p"/document/#{id}/trash") |> redirected_to() == "/"

    for conn <- [conn, ann_conn],
        do: assert(conn |> get(~p"/document/#{id}") |> html_response(404))

    delete(ann_conn, ~p"/document/#{id}/trash")
    assert conn |> get(~p"/document/#{id}") |> html_response(200)

    post(ann_conn, ~p"/document/#{id}/trash")
    delete(ann_conn, ~p"/document/#{id}")
    for table <- [Documents, Operations, Thread, Comment], do: refute(Repo.exists?(table))
    assert {:error, :not_found} = DocumentServer.snapshot(id)
  end

  defp document("/document/" <> id), do: Repo.get!(Documents, id)

  defp log_in(conn, user),
    do: init_test_session(conn, user_token: Accounts.create_session_token(user))
end
