defmodule GoogleDocsClone.Design.HTML do
  @moduledoc "Designs as HTML, for published pages and for pictures on the home page."

  import Phoenix.HTML, only: [html_escape: 1, safe_to_string: 1]

  alias GoogleDocsClone.Design.{Layer, Style, Tree}

  @css_path Path.join(__DIR__, "design.css")
  @external_resource @css_path
  @css File.read!(@css_path)
  # Pages that were drawn for a small screen don't have to adapt to one.
  @widest %{"phone" => 640, "tablet" => 1024}

  def css, do: @css

  @doc "`href` gives the address for a layer's link, or nil when it doesn't work."
  @spec page(map(), (String.t() -> String.t() | nil)) :: iodata()
  def page(%{layer: layer} = page, href \\ fn _ -> nil end) do
    adapts = for {name, width} <- @widest, (layer["w"] || 100) > width, do: " adapts-#{name}"
    kind = if Style.layout(layer) == "free", do: "free", else: "flow"
    size = "--page-width:#{layer["w"] || 100}px;--page-height:#{layer["h"] || 100}px"

    [
      ~s(<div class="page #{kind}-page),
      adapts,
      ~s(" style="#{size}">),
      layer(page, nil, 0, href),
      "</div>"
    ]
  end

  defp layer(%{layer: %{"hidden" => true}}, _place, _order, _href), do: []

  defp layer(%{layer: layer} = node, place, order, href) do
    link = layer["link"] && href.(layer["link"])
    # Links can't be in each other.
    inner_href = if link, do: fn _ -> nil end, else: href

    attributes = [
      {"class", Style.classes(layer, place)},
      {"style", Style.style(layer, place, order)}
    ]

    link_attributes =
      cond do
        link == nil -> []
        String.starts_with?(link, "/") -> [{"href", link}]
        true -> [{"href", link}, {"rel", "noopener"}]
      end

    element(node, attributes, link_attributes, inner_href)
  end

  defp element(%{layer: %{"type" => "text"} = layer}, attributes, link, _href) do
    text = layer["text"] || ""
    text = if link == [], do: escape(text), else: tag("a", link, escape(text))
    tag(layer["tag"] || "p", attributes, text)
  end

  # Without a picture yet, it's a box like others.
  defp element(%{layer: %{"type" => "image", "image" => source} = layer}, attributes, link, _href) do
    image = [{"alt", layer["alt"] || ""}, {"loading", "lazy"}, {"src", source}]

    if link == [],
      do: ["<img", attributes(attributes ++ image), ">"],
      else: tag("a", attributes ++ link, ["<img", attributes(image), ">"])
  end

  defp element(%{layer: layer, children: children}, attributes, link, href) do
    orders = Style.reading_order(layer, children)
    content = Enum.zip_with(children, orders, &layer(&1, Style.layout(layer), &2, href))
    tag(if(link == [], do: "div", else: "a"), attributes ++ link, content)
  end

  defp tag(name, attributes, content),
    do: ["<", name, attributes(attributes), ">", content, "</", name, ">"]

  defp attributes(attributes),
    do: for({name, value} <- attributes, do: [" ", name, ~s(="), escape(value), ~s(")])

  defp escape(text), do: text |> html_escape() |> safe_to_string()

  @doc "Whether a design needs fonts that browsers don't have."
  def web_fonts?(node) do
    layer = node.layer

    (layer["type"] == "text" and web_font?(layer["font"] || "inter")) or
      Enum.any?(node.children, &web_fonts?/1)
  end

  defp web_font?(font),
    do: Layer.theme()["fonts"][font] |> List.last() |> String.contains?("Variable")

  @doc "The start of what a page says, for search engines and link previews."
  def description(page) do
    page
    |> Tree.all_text()
    |> List.flatten()
    |> Enum.join(" ")
    |> String.replace(~r/\s+/, " ")
    |> String.slice(0, 200)
  end
end
