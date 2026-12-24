defmodule GoogleDocsCloneWeb.GoogleLogin do
  @moduledoc "Logging in with Google. It's off unless the `:google` config has a client id and secret."

  use GoogleDocsCloneWeb, :verified_routes

  alias Assent.Strategy.Google

  @max_name_length 40

  def enabled?, do: Application.get_env(:google_docs_clone, :google) != nil

  @doc "Where to send the browser, and the `session_params` to keep for `fetch_profile/3`."
  def authorize_url(conn), do: conn |> config() |> Google.authorize_url()

  def fetch_profile(conn, params, session_params) do
    config = conn |> config() |> Keyword.put(:session_params, session_params)

    # Documents are shared by email address, so it has to be really theirs.
    with {:ok, %{user: %{"email_verified" => true} = claims}} <- Google.callback(config, params) do
      name = claims["name"] || claims["email"] |> String.split("@") |> hd()

      {:ok,
       %{
         google_id: claims["sub"],
         email: claims["email"],
         name: String.slice(name, 0, @max_name_length)
       }}
    else
      {:ok, _} -> {:error, :email_not_verified}
      error -> error
    end
  end

  defp config(conn) do
    callback = %{conn | request_path: ~p"/auth/google/callback", query_string: ""}

    Application.fetch_env!(:google_docs_clone, :google)
    |> Keyword.merge(
      redirect_uri: Plug.Conn.request_url(callback),
      nonce: true,
      code_verifier: true
    )
  end
end
