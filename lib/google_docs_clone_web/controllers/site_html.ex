defmodule GoogleDocsCloneWeb.SiteHTML do
  use GoogleDocsCloneWeb, :html

  alias GoogleDocsClone.Design

  embed_templates "site_html/*"

  defp page_title(%{title: title, paths: paths, page: page}) do
    name = page.layer["name"]
    if paths[page.id] == "" or name in [nil, ""], do: title, else: "#{name} - #{title}"
  end

  # Links to pages that were deleted don't work.
  defp href("page:" <> id, %{slug: slug, paths: paths}) do
    case paths do
      %{^id => ""} -> ~p"/p/#{slug}"
      %{^id => path} -> ~p"/p/#{slug}/#{path}"
      _ -> nil
    end
  end

  defp href(link, _site), do: link

  # A stylesheet in a page can't be escaped like the rest of it.
  defp css, do: raw("<style>\n#{Design.HTML.css()}</style>")
end
