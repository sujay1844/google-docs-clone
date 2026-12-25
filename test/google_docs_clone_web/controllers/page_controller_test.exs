defmodule GoogleDocsCloneWeb.PageControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  test "GET / invites newcomers to create a document", %{conn: conn} do
    html = conn |> get(~p"/") |> html_response(200)
    assert html =~ "Documents and designs you open in this browser will be listed here."
    assert html =~ "New document"
  end

  test "GET / lists the documents opened in this browser, latest first", %{conn: conn} do
    for id <- ["list-a", "list-b", "list-other"], do: document_fixture(id, title: "Title #{id}")

    conn = conn |> get(~p"/document/list-a") |> get(~p"/document/list-b")
    assert listed_ids(conn) == ["list-b", "list-a"]

    conn = get(conn, ~p"/document/list-a")
    assert listed_ids(conn) == ["list-a", "list-b"]

    html = conn |> get(~p"/") |> html_response(200)
    assert html =~ "Title list-a"
    refute html =~ "Title list-other"
  end

  test "the list stays within the cookie size limit", %{conn: conn} do
    ids = for n <- 1..55, do: String.pad_leading("#{n}", 40, "x")
    long_id = String.duplicate("y", 5000)
    for id <- [long_id | ids], do: document_fixture(id)
    conn = Enum.reduce(ids, conn, &get(&2, ~p"/document/#{&1}"))
    assert listed_ids(conn) == ids |> Enum.reverse() |> Enum.take(40)

    conn = get(conn, ~p"/document/#{long_id}")
    assert html_response(conn, 200)
  end

  test "POST /document redirects to a new document", %{conn: conn} do
    conn = post(conn, ~p"/document")
    assert redirected_to(conn) =~ ~r"^/document/[\w-]{22}$"
  end

  defp listed_ids(conn) do
    html = conn |> get(~p"/") |> html_response(200)
    for [_, id] <- Regex.scan(~r{href="/document/([^"]+)"}, html), do: id
  end
end
