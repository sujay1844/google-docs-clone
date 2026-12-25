defmodule GoogleDocsCloneWeb.DocumentControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  alias GoogleDocsClone.{Accounts, Documents, DocumentServer, Repo, Sharing}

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

  defp log_in(conn, user),
    do: init_test_session(conn, user_token: Accounts.create_session_token(user))
end
