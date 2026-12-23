defmodule GoogleDocsCloneWeb.UserControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  import Ecto.Query

  alias GoogleDocsClone.{Accounts, DocumentServer, Repo}
  alias GoogleDocsClone.Accounts.{User, UserToken}
  alias GoogleDocsCloneWeb.{Endpoint, UserAuth}

  @password "correct horse battery"
  @valid %{"name" => "Ann", "email" => "ann@example.com", "password" => @password}

  describe "sign up" do
    test "creates an account and logs in", %{conn: conn} do
      conn = post(conn, ~p"/sign-up", user: @valid)
      assert redirected_to(conn) == ~p"/"

      html = conn |> get(~p"/") |> html_response(200)
      assert html =~ "Ann"
      assert html =~ "Log out"

      user = Repo.get_by!(User, email: "ANN@example.com")
      assert user.hashed_password != @password
    end

    test "explains what is wrong", %{conn: conn} do
      user_fixture(@valid)

      for {changes, error} <- [
            {%{"name" => " "}, "Name can&#39;t be blank"},
            {%{"name" => String.duplicate("a", 41)}, "Name is too long"},
            {%{"email" => "ann"}, "Email must have the @ sign"},
            {%{"email" => "Ann@Example.com"}, "Email has already been taken"},
            {%{"password" => "short"}, "Password must have at least 12 characters"},
            {%{"password" => String.duplicate("é", 40)}, "Password is too long"}
          ] do
        conn = post(conn, ~p"/sign-up", user: Map.merge(@valid, changes))
        assert html_response(conn, 422) =~ error
      end

      assert Repo.aggregate(User, :count) == 1
    end

    test "needs the invite code when one is set", %{conn: conn} do
      Application.put_env(:google_docs_clone, :invite_code, "let-me-in")
      on_exit(fn -> Application.delete_env(:google_docs_clone, :invite_code) end)

      assert conn |> get(~p"/sign-up") |> html_response(200) =~ "Invite code"

      for params <- [@valid, Map.put(@valid, "invite_code", "wrong")] do
        assert conn |> post(~p"/sign-up", user: params) |> html_response(422) =~
                 "Invite code is not valid"
      end

      conn = post(conn, ~p"/sign-up", user: Map.put(@valid, "invite_code", "let-me-in"))
      assert redirected_to(conn) == ~p"/"
    end
  end

  describe "log in" do
    test "works with the right password only", %{conn: conn} do
      user_fixture(@valid)

      for {email, password} <- [{"ann@example.com", "wrong"}, {"bob@example.com", @password}] do
        conn = post(conn, ~p"/log-in", user: %{email: email, password: password})
        assert html_response(conn, 422) =~ "Wrong email or password"
        refute get_session(conn, :user_token)
      end

      conn = log_in(conn, "Ann@example.com")
      assert redirected_to(conn) == ~p"/"
      assert conn |> get(~p"/log-in") |> redirected_to() == ~p"/"
    end

    test "starts a new session, so a planted one is useless", %{conn: conn} do
      user_fixture(@valid)
      conn = conn |> init_test_session(planted: "value") |> log_in()
      refute get_session(conn, :planted)
      assert conn.private.plug_session_info == :renew
    end

    test "expires after 60 days", %{conn: conn} do
      user_fixture(@valid)
      conn = log_in(conn)

      for {days, logged_in?} <- [{59, true}, {61, false}] do
        inserted_at = DateTime.add(DateTime.utc_now(:second), -days, :day)
        Repo.update_all(UserToken, set: [inserted_at: inserted_at])
        assert conn |> get(~p"/") |> html_response(200) =~ "Log out" == logged_in?
      end
    end

    test "marks the cookie as secure behind an HTTPS proxy", %{conn: conn} do
      user_fixture(@valid)
      refute log_in(conn).resp_cookies["_google_docs_clone_key"][:secure]

      conn = conn |> put_req_header("x-forwarded-proto", "https") |> log_in()
      assert [cookie] = get_resp_header(conn, "set-cookie")
      assert cookie =~ "secure"
      assert cookie =~ "HttpOnly"
    end
  end

  test "logging out ends the session on the server and disconnects open documents", %{conn: conn} do
    user = user_fixture(@valid)
    conn = log_in(conn)
    token = get_session(conn, :user_token)
    Endpoint.subscribe(UserAuth.socket_id(user))

    out = delete(conn, ~p"/log-out")
    assert redirected_to(out) == ~p"/"
    assert out |> get(~p"/") |> html_response(200) =~ "Log in"

    assert_received %Phoenix.Socket.Broadcast{event: "disconnect"}
    refute Accounts.get_user_by_session_token(token)
  end

  test "documents opened in this browser are added to the account", %{conn: conn} do
    user_fixture(@valid)
    for id <- ["a", "b", "c"], do: DocumentServer.set_title(id, "Title #{id}")

    log_in(conn) |> get(~p"/document/a")

    browser = conn |> get(~p"/document/b") |> get(~p"/document/c")
    Repo.delete_all(from d in "documents", where: d.id == "b")
    assert browser |> log_in() |> listed_ids() == ["c", "a"]

    assert conn |> log_in() |> get(~p"/document/a") |> listed_ids() == ["a", "c"]
    assert listed_ids(conn) == []

    user_fixture(%{"email" => "bob@example.com"})
    assert conn |> log_in("bob@example.com") |> listed_ids() == []
  end

  test "resetting a password logs out everywhere", %{conn: conn} do
    user_fixture(@valid)
    conn = log_in(conn)

    assert {:ok, password} = Accounts.reset_password("ann@example.com")
    assert conn |> get(~p"/") |> html_response(200) =~ "Log in"
    refute Accounts.get_user_by_email_and_password("ann@example.com", @password)
    assert Accounts.get_user_by_email_and_password("ann@example.com", password)
    assert Accounts.reset_password("nobody@example.com") == {:error, :not_found}
  end

  defp log_in(conn, email \\ "ann@example.com") do
    post(conn, ~p"/log-in", user: %{email: email, password: @password})
  end

  defp listed_ids(conn) do
    html = conn |> get(~p"/") |> html_response(200)
    for [_, id] <- Regex.scan(~r{href="/document/([^"]+)"}, html), do: id
  end
end
