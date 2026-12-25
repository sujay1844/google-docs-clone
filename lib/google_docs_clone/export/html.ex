defmodule GoogleDocsClone.Export.HTML do
  @moduledoc "Documents as HTML, for the previews in the document list."

  alias GoogleDocsClone.Export

  @tags [
    {"bold", "strong"},
    {"italic", "em"},
    {"underline", "u"},
    {"strike", "s"},
    {"code", "code"}
  ]

  @doc "The document as iodata that's safe to put in a page. Previews are in a link, so they can't have any."
  def render(delta), do: for(block <- Export.blocks(delta), do: [block(block), "\n"])

  defp block(:divider), do: "<hr>"

  defp block({:heading, line}),
    do: element("h#{line.format["header"]}", line)

  defp block({:paragraph, line}), do: element("p", line)
  defp block({:quote, line}), do: element("blockquote", line)

  defp block({:code, lines}) do
    ["<pre><code>", lines |> Enum.map(&text/1) |> Enum.intersperse("\n"), "</code></pre>"]
  end

  defp block({:table, rows}) do
    rows = for cells <- rows, do: ["<tr>", Enum.map(cells, &element("td", &1)), "</tr>"]
    ["<table><tbody>", rows, "</tbody></table>"]
  end

  defp block({:list, lines}), do: lines |> Export.nest() |> list()

  defp list([]), do: []

  defp list(items) do
    items
    |> Enum.chunk_by(fn {line, _} -> list_tag(line) end)
    |> Enum.map(fn [{first, _} | _] = items ->
      {tag, attributes} = list_tag(first)
      items = for {line, below} <- items, do: item(line, below)
      ["<", tag, attributes, ">", items, "</", tag, ">"]
    end)
  end

  defp list_tag(%{format: %{"list" => "ordered"}}), do: {"ol", ""}
  defp list_tag(%{format: %{"list" => "bullet"}}), do: {"ul", ""}
  defp list_tag(_line), do: {"ul", ~s( class="to-do")}

  defp item(line, below) do
    box =
      case line.format["list"] do
        "checked" -> ~s(<input type="checkbox" checked disabled> )
        "unchecked" -> ~s(<input type="checkbox" disabled> )
        _ -> ""
      end

    ["<li", style(line), ">", box, runs(line), list(below), "</li>"]
  end

  defp element(tag, line) do
    # An empty paragraph would have no height.
    content = if line.runs == [], do: "<br>", else: runs(line)
    ["<", tag, style(line), ">", content, "</", tag, ">"]
  end

  defp style(%{format: format}) do
    align = if align = format["align"], do: "text-align: #{align};"
    indent = if format["indent"] && !format["list"], do: "margin-left: #{3 * format["indent"]}em;"
    style_attribute([align, indent])
  end

  defp style_attribute(styles) do
    case Enum.filter(styles, & &1) do
      [] -> ""
      styles -> [~s( style="), styles |> Enum.join(" ") |> escape(), ~s(")]
    end
  end

  defp runs(line), do: Enum.map(line.runs, &run/1)

  defp run({%{"divider" => _}, _format}), do: "<hr>"

  defp run({%{"image" => url}, format}) do
    width = if width = format["width"], do: [~s( width="), escape(width), ~s(")], else: ""
    alt = escape(format["alt"] || "")

    [~s(<img loading="lazy" src="), escape(url), ~s(" alt="), alt, ~s("), width, ">"]
    |> link(format)
  end

  defp run({text, format}) do
    color = if format["color"], do: "color: #{format["color"]};"
    background = if format["background"], do: "background-color: #{format["background"]};"
    style = style_attribute([color, background])
    text = if style == "", do: escape(text), else: ["<span", style, ">", escape(text), "</span>"]

    for({name, tag} <- @tags, format[name], do: tag)
    |> Enum.reverse()
    |> Enum.reduce(text, fn tag, content -> ["<", tag, ">", content, "</", tag, ">"] end)
    |> link(format)
  end

  defp link(content, %{"link" => _}), do: [~s(<span class="link">), content, "</span>"]
  defp link(content, _format), do: content

  defp text(line), do: for({text, _} when is_binary(text) <- line.runs, do: escape(text))

  defp escape(text), do: Plug.HTML.html_escape_to_iodata(text)
end
