defmodule GoogleDocsCloneWeb.PageControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  test "GET / redirects to a new document", %{conn: conn} do
    conn = get(conn, ~p"/")
    assert redirected_to(conn) =~ ~r"^/document/\w{10}$"
  end
end
