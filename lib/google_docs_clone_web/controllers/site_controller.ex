defmodule GoogleDocsCloneWeb.SiteController do
  @moduledoc "Websites that people made with a design."
  use GoogleDocsCloneWeb, :controller

  alias GoogleDocsClone.Site

  # Nothing on these pages can run, load from elsewhere or send anything.
  @policy "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'self' 'unsafe-inline'; " <>
            "base-uri 'none'; form-action 'none'; frame-ancestors 'self'"

  def show(conn, %{"slug" => slug} = params) do
    conn = put_resp_header(conn, "content-security-policy", @policy)

    if site = Site.find_page(slug, params["path"] || "") do
      conn |> put_resp_header("cache-control", "no-cache") |> render(:show, site)
    else
      conn |> put_status(404) |> render(:not_found)
    end
  end
end
