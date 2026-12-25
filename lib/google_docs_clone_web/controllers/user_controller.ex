defmodule GoogleDocsCloneWeb.UserController do
  use GoogleDocsCloneWeb, :controller

  require Logger

  alias GoogleDocsClone.Accounts
  alias GoogleDocsCloneWeb.{GoogleLogin, UserAuth}

  def log_in(conn, params) do
    conn = put_session(conn, :log_in_for_document, params["document"])

    case GoogleLogin.authorize_url(conn) do
      {:ok, %{url: url, session_params: session_params}} ->
        conn |> put_session(:google_login, session_params) |> redirect(external: url)

      {:error, error} ->
        log_in_failed(conn, error)
    end
  end

  def google_callback(conn, params) do
    session_params = get_session(conn, :google_login)
    conn |> delete_session(:google_login) |> finish_log_in(params, session_params)
  end

  def invite(conn, _params), do: render_invite(conn, get_session(conn, :invited_profile), nil)

  def accept_invite(conn, %{"code" => code}) do
    profile = get_session(conn, :invited_profile)

    if profile && Accounts.valid_invite_code?(code),
      do: UserAuth.log_in_user(conn, Accounts.save_user(profile)),
      else: render_invite(conn, profile, "That invite code isn't right")
  end

  def log_out(conn, _params), do: UserAuth.log_out_user(conn)

  # There is no login in progress when the page is reloaded.
  defp finish_log_in(conn, _params, nil), do: redirect(conn, to: ~p"/")

  defp finish_log_in(conn, %{"error" => "access_denied"}, _), do: redirect(conn, to: ~p"/")

  defp finish_log_in(conn, params, session_params) do
    case GoogleLogin.fetch_profile(conn, params, session_params) do
      {:ok, profile} ->
        if Accounts.can_log_in?(profile),
          do: UserAuth.log_in_user(conn, Accounts.save_user(profile)),
          else: conn |> put_session(:invited_profile, profile) |> redirect(to: ~p"/invite")

      {:error, error} ->
        log_in_failed(conn, error)
    end
  end

  defp render_invite(conn, nil, _error), do: redirect(conn, to: ~p"/")

  defp render_invite(conn, profile, error) do
    conn
    |> put_status(if error, do: 422, else: 200)
    |> render(:invite, page_title: "Invite code", email: profile.email, error: error)
  end

  defp log_in_failed(conn, error) do
    Logger.warning("Google login failed: #{inspect(error)}")
    conn |> put_status(400) |> render(:log_in_failed, page_title: "Login failed")
  end
end
