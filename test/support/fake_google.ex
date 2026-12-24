defmodule GoogleDocsClone.FakeGoogle do
  @moduledoc "Answers the requests that logging in with Google makes, with a real signature."

  @behaviour Assent.HTTPAdapter

  alias Assent.HTTPAdapter.HTTPResponse

  @issuer "https://accounts.google.com"

  @doc "What the next logins in this test get back. `sign_with` can be another key than Google's."
  def respond_with(claims, sign_with \\ key()) do
    now = System.os_time(:second)

    claims =
      Map.merge(%{"iss" => @issuer, "aud" => "test", "iat" => now, "exp" => now + 60}, claims)

    content = encode(%{"alg" => "RS256", "kid" => "test"}) <> "." <> encode(claims)
    signature = :public_key.sign(content, :sha256, sign_with)
    Process.put(__MODULE__, content <> "." <> Base.url_encode64(signature, padding: false))
  end

  def new_key, do: :public_key.generate_key({:rsa, 2048, 65537})

  @impl true
  def request(:get, @issuer <> "/.well-known/openid-configuration", _body, _headers, _opts) do
    respond(%{
      issuer: @issuer,
      authorization_endpoint: @issuer <> "/authorize",
      token_endpoint: @issuer <> "/token",
      jwks_uri: @issuer <> "/keys"
    })
  end

  def request(:post, @issuer <> "/token", _body, _headers, _opts) do
    respond(%{access_token: "unused", token_type: "Bearer", id_token: Process.get(__MODULE__)})
  end

  def request(:get, @issuer <> "/keys", _body, _headers, _opts) do
    [n, e] = for i <- [2, 3], do: key() |> elem(i) |> :binary.encode_unsigned()
    [n, e] = for number <- [n, e], do: Base.url_encode64(number, padding: false)
    respond(%{keys: [%{kty: "RSA", kid: "test", alg: "RS256", n: n, e: e}]})
  end

  defp respond(body) do
    headers = [{"content-type", "application/json"}]
    {:ok, %HTTPResponse{status: 200, headers: headers, body: JSON.encode!(body)}}
  end

  defp encode(map), do: map |> JSON.encode!() |> Base.url_encode64(padding: false)

  defp key do
    with nil <- :persistent_term.get(__MODULE__, nil) do
      key = new_key()
      :persistent_term.put(__MODULE__, key)
      key
    end
  end
end
