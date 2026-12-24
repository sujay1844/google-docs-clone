defmodule GoogleDocsClone.Export.HTML do
  @moduledoc "Documents as HTML, for files and for the previews in the document list."

  alias GoogleDocsClone.{Delta, Export}

  @style_path Path.join(__DIR__, "document.css")
  @external_resource @style_path
  # The app's stylesheet includes these too.
  @style File.read!(@style_path)

  # A picture can be in a document many times.
  @max_embedded_bytes 25_000_000

  @tags [
    {"bold", "strong"},
    {"italic", "em"},
    {"underline", "u"},
    {"strike", "s"},
    {"code", "code"}
  ]

  def file(title, delta, images) do
    delta = delta |> embed(images) |> Export.link_images(%{})

    [
      ~s(<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n),
      ~s(<meta name="viewport" content="width=device-width, initial-scale=1">\n),
      ["<title>", escape(title), "</title>\n<style>\n", @style, "</style>\n</head>\n"],
      ~s(<body class="document" style="max-width: 40rem; margin: 3rem auto; padding: 0 1rem">\n),
      render(delta),
      "</body>\n</html>\n"
    ]
  end

  # The file has the pictures in it, so that it also works without this app.
  defp embed(delta, images) do
    {ops, _total} =
      delta
      |> Delta.ops()
      |> Enum.map_reduce(0, fn op, total ->
        with %{"insert" => %{"image" => path}} <- op,
             %{^path => %{data: data, content_type: type}} <- images,
             total = total + byte_size(data),
             true <- total <= @max_embedded_bytes do
          url = "data:#{type};base64,#{Base.encode64(data)}"
          {%{op | "insert" => %{"image" => url}}, total}
        else
          _ -> {op, total}
        end
      end)

    Delta.wrap(ops)
  end

  @doc "The document as iodata that's safe to put in a page. Previews are in a link, so they can't have any."
  def render(delta, opts \\ []) do
    links? = Keyword.get(opts, :links, true)
    for block <- Export.blocks(delta), do: [block(block, links?), "\n"]
  end

  defp block(:divider, _), do: "<hr>"

  defp block({:heading, line}, links?),
    do: element("h#{line.format["header"]}", line, links?)

  defp block({:paragraph, line}, links?), do: element("p", line, links?)
  defp block({:quote, line}, links?), do: element("blockquote", line, links?)

  defp block({:code, lines}, _) do
    ["<pre><code>", lines |> Enum.map(&text/1) |> Enum.intersperse("\n"), "</code></pre>"]
  end

  defp block({:table, rows}, links?) do
    rows = for cells <- rows, do: ["<tr>", Enum.map(cells, &element("td", &1, links?)), "</tr>"]
    ["<table><tbody>", rows, "</tbody></table>"]
  end

  defp block({:list, lines}, links?), do: lines |> Export.nest() |> list(links?)

  defp list([], _links?), do: []

  defp list(items, links?) do
    items
    |> Enum.chunk_by(fn {line, _} -> list_tag(line) end)
    |> Enum.map(fn [{first, _} | _] = items ->
      {tag, attributes} = list_tag(first)
      items = for {line, below} <- items, do: item(line, below, links?)
      ["<", tag, attributes, ">", items, "</", tag, ">"]
    end)
  end

  defp list_tag(%{format: %{"list" => "ordered"}}), do: {"ol", ""}
  defp list_tag(%{format: %{"list" => "bullet"}}), do: {"ul", ""}
  defp list_tag(_line), do: {"ul", ~s( class="to-do")}

  defp item(line, below, links?) do
    box =
      case line.format["list"] do
        "checked" -> ~s(<input type="checkbox" checked disabled> )
        "unchecked" -> ~s(<input type="checkbox" disabled> )
        _ -> ""
      end

    ["<li", style(line), ">", box, runs(line, links?), list(below, links?), "</li>"]
  end

  defp element(tag, line, links?) do
    # An empty paragraph would have no height.
    content = if line.runs == [], do: "<br>", else: runs(line, links?)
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

  defp runs(line, links?), do: Enum.map(line.runs, &run(&1, links?))

  defp run({%{"divider" => _}, _format}, _links?), do: "<hr>"

  defp run({%{"image" => url}, format}, links?) do
    width = if width = format["width"], do: [~s( width="), escape(width), ~s(")], else: ""
    alt = escape(format["alt"] || "")

    [~s(<img loading="lazy" src="), escape(url), ~s(" alt="), alt, ~s("), width, ">"]
    |> link(format, links?)
  end

  defp run({text, format}, links?) do
    color = if format["color"], do: "color: #{format["color"]};"
    background = if format["background"], do: "background-color: #{format["background"]};"
    style = style_attribute([color, background])
    text = if style == "", do: escape(text), else: ["<span", style, ">", escape(text), "</span>"]

    for({name, tag} <- @tags, format[name], do: tag)
    |> Enum.reverse()
    |> Enum.reduce(text, fn tag, content -> ["<", tag, ">", content, "</", tag, ">"] end)
    |> link(format, links?)
  end

  defp link(content, %{"link" => _}, false), do: [~s(<span class="link">), content, "</span>"]

  defp link(content, %{"link" => url}, true),
    do: [~s(<a href="), escape(url), ~s(">), content, "</a>"]

  defp link(content, _format, _links?), do: content

  defp text(line), do: for({text, _} when is_binary(text) <- line.runs, do: escape(text))

  defp escape(text), do: Plug.HTML.html_escape_to_iodata(text)
end
