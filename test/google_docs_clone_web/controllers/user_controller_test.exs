defmodule GoogleDocsCloneWeb.UserControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  import Ecto.Query
  import ExUnit.CaptureLog

  alias GoogleDocsClone.{Accounts, FakeGoogle, Repo, Sharing}
  alias GoogleDocsClone.Accounts.{User, UserToken}
  alias GoogleDocsCloneWeb.{Endpoint, UserAuth}

  @ann %{"sub" => "1", "email" => "ann@example.com", "email_verified" => true, "name" => "Ann"}
  @bob %{"sub" => "2", "email" => "bob@example.com", "email_verified" => true, "name" => "Bob"}

  describe "logging in" do
    test "creates an account the first time and updates it after that", %{conn: conn} do
      html = conn |> log_in() |> get(~p"/") |> html_response(200)
      assert html =~ "Ann"
      assert html =~ "Log out"

      long_name = String.duplicate("é", 41)
      log_in(conn, %{@ann | "email" => "new@example.com", "name" => long_name})
      assert [%{google_id: "1", email: "new@example.com", name: name}] = Repo.all(User)
      assert name == String.duplicate("é", 40)

      log_in(conn, Map.delete(@bob, "name"))
      assert Repo.get_by!(User, google_id: "2").name == "bob"
    end

    test "asks Google for a name and email, and to come back to the address in use", %{conn: conn} do
      conn =
        %{conn | host: "docs.fly.dev"}
        |> put_req_header("x-forwarded-proto", "https")
        |> post(~p"/log-in")

      assert "https://accounts.google.com/authorize?" <> query = redirected_to(conn)

      assert %{
               "client_id" => "test",
               "scope" => "openid email profile",
               "redirect_uri" => "https://docs.fly.dev/auth/google/callback",
               "code_challenge_method" => "S256"
             } = URI.decode_query(query)

      assert [cookie] = get_resp_header(conn, "set-cookie")
      assert cookie =~ "secure"
      assert cookie =~ "HttpOnly"
    end

    test "fails when the response isn't from Google or isn't for this login", %{conn: conn} do
      in_an_hour = System.os_time(:second) + 3600

      for {claims, key} <- [
            {%{}, FakeGoogle.new_key()},
            {%{"aud" => "another-app"}, nil},
            {%{"iss" => "https://example.com"}, nil},
            {%{"exp" => in_an_hour - 7200}, nil},
            {%{"nonce" => "from-another-login"}, nil},
            {%{"email_verified" => false}, nil}
          ] do
        assert_fails(fn -> log_in(conn, Map.merge(@ann, claims), key) end)
      end

      started = post(conn, ~p"/log-in")
      FakeGoogle.respond_with(@ann)
      assert_fails(fn -> get(started, ~p"/auth/google/callback?code=code&state=wrong") end)
      assert_fails(fn -> get(started, ~p"/auth/google/callback") end)
      assert Repo.all(User) == []
    end

    test "can't be finished without starting it here", %{conn: conn} do
      FakeGoogle.respond_with(@ann)
      conn = get(conn, ~p"/auth/google/callback?code=code&state=x")
      assert redirected_to(conn) == ~p"/"
      refute get_session(conn, :user_token)
    end

    test "leads back to the document it was started from", %{conn: conn} do
      put_env(:invite_code, "let-me-in")
      conn = log_in(conn, @ann, nil, document: "a b")
      assert redirected_to(conn) == ~p"/invite"
      assert conn |> post(~p"/invite", code: "let-me-in") |> redirected_to() == "/document/a%20b"
    end

    test "can be cancelled", %{conn: conn} do
      conn = conn |> post(~p"/log-in") |> get(~p"/auth/google/callback?error=access_denied")
      assert redirected_to(conn) == ~p"/"
    end

    test "is hidden when Google isn't set up", %{conn: conn} do
      assert conn |> get(~p"/") |> html_response(200) =~ "Continue with Google"
      put_env(:google, nil)
      refute conn |> get(~p"/") |> html_response(200) =~ "Continue with Google"
    end

    test "starts a new session, so a planted one is useless", %{conn: conn} do
      conn = conn |> init_test_session(planted: "value") |> log_in()
      refute get_session(conn, :planted)
      assert conn.private.plug_session_info == :renew
      assert conn |> post(~p"/log-in") |> redirected_to() == ~p"/"
    end

    test "expires after 60 days", %{conn: conn} do
      conn = log_in(conn)

      for {days, logged_in?} <- [{59, true}, {61, false}] do
        inserted_at = DateTime.add(DateTime.utc_now(:second), -days, :day)
        Repo.update_all(UserToken, set: [inserted_at: inserted_at])
        assert conn |> get(~p"/") |> html_response(200) =~ "Log out" == logged_in?
      end
    end
  end

  test "new people need the invite code when one is set", %{conn: conn} do
    log_in(conn, @bob)
    put_env(:invite_code, "let-me-in")
    assert conn |> log_in(@bob) |> redirected_to() == ~p"/"

    assert conn |> get(~p"/invite") |> redirected_to() == ~p"/"
    assert conn |> post(~p"/invite", code: "let-me-in") |> redirected_to() == ~p"/"

    conn = log_in(conn)
    assert redirected_to(conn) == ~p"/invite"
    assert conn |> get(~p"/invite") |> html_response(200) =~ "ann@example.com"
    assert conn |> get(~p"/") |> html_response(200) =~ "Continue with Google"

    assert conn |> post(~p"/invite", code: "wrong") |> html_response(422) =~
             "code isn&#39;t right"

    refute Repo.get_by(User, google_id: "1")

    conn = post(conn, ~p"/invite", code: "let-me-in")
    assert redirected_to(conn) == ~p"/"
    assert conn |> get(~p"/") |> html_response(200) =~ "Log out"
    assert conn |> recycle() |> delete(~p"/log-out") |> log_in() |> redirected_to() == ~p"/"
  end

  test "logging out ends the session on the server and disconnects open documents", %{conn: conn} do
    conn = log_in(conn)
    token = get_session(conn, :user_token)
    Endpoint.subscribe(UserAuth.socket_id(Repo.one!(User)))

    out = delete(conn, ~p"/log-out")
    assert redirected_to(out) == ~p"/"
    assert out |> get(~p"/") |> html_response(200) =~ "Continue with Google"

    assert_received %Phoenix.Socket.Broadcast{event: "disconnect"}
    refute Accounts.get_user_by_session_token(token)
  end

  test "documents opened in this browser are added to the account", %{conn: conn} do
    for id <- ["a", "b", "c"], do: document_fixture(id, title: "Title #{id}")

    log_in(conn) |> get(~p"/document/a")

    browser = conn |> get(~p"/document/b") |> get(~p"/document/c")
    Repo.delete_all(from d in "documents", where: d.id == "b")
    assert browser |> log_in() |> listed_ids() == ["c", "a"]

    assert conn |> log_in() |> get(~p"/document/a") |> listed_ids() == ["a", "c"]
    assert listed_ids(conn) == []
    assert conn |> log_in(@bob) |> listed_ids() == []
  end

  test "documents made before logging in become this person's", %{conn: conn} do
    guest = post(conn, ~p"/document")
    "/document/" <> made = redirected_to(guest)
    document_fixture("opened")

    guest |> get(~p"/document/opened") |> log_in()
    owner = Repo.get_by!(User, google_id: @ann["sub"])
    assert Sharing.role(made, owner) == "owner"
    # Whoever has the link already can still use it.
    assert Sharing.role(made, nil) == "editor"
    assert Sharing.role("opened", owner) == "editor"

    # Someone else who logs in to the same browser later doesn't get it.
    guest |> log_in(@bob)
    assert Sharing.role(made, Repo.get_by!(User, google_id: @bob["sub"])) == "editor"
  end

  test "a full document list leaves room in the cookie to log in", %{conn: conn} do
    put_env(:invite_code, "let-me-in")
    ids = for i <- 1..40, do: String.pad_leading("#{i}", 40, "x")
    email = String.duplicate("a", 64) <> "@example.com"
    created = for _ <- 1..20, do: String.duplicate("x", 22)

    conn =
      conn
      |> init_test_session(recent_documents: ids, created_documents: created)
      |> log_in(%{@ann | "email" => email})

    assert redirected_to(conn) == ~p"/invite"
  end

  defp log_in(conn, person \\ @ann, key \\ nil, params \\ []) do
    conn = post(conn, ~p"/log-in", params)
    %{"state" => state, "nonce" => nonce} = conn |> redirected_to() |> query()
    claims = Map.put_new(person, "nonce", nonce)
    if key, do: FakeGoogle.respond_with(claims, key), else: FakeGoogle.respond_with(claims)
    get(conn, ~p"/auth/google/callback?#{[code: "code", state: state]}")
  end

  defp query(url), do: url |> URI.parse() |> Map.fetch!(:query) |> URI.decode_query()

  defp assert_fails(log_in) do
    assert capture_log(fn ->
             conn = log_in.()
             assert html_response(conn, 400) =~ "Login failed"
             refute get_session(conn, :user_token)
           end) =~ "Google login failed"
  end

  defp put_env(key, value) do
    before = Application.get_env(:google_docs_clone, key)
    Application.put_env(:google_docs_clone, key, value)
    on_exit(fn -> Application.put_env(:google_docs_clone, key, before) end)
  end

  defp listed_ids(conn) do
    html = conn |> get(~p"/") |> html_response(200)
    for [_, id] <- Regex.scan(~r{href="/document/([^"]+)"}, html), do: id
  end
end
