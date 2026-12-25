defmodule GoogleDocsClone.Markdown do
  @moduledoc "Turns Markdown into a rich text document."

  require Logger

  alias GoogleDocsClone.{Delta, Formats}

  @inline %{
    "strong" => %{"bold" => true},
    "b" => %{"bold" => true},
    "em" => %{"italic" => true},
    "i" => %{"italic" => true},
    "del" => %{"strike" => true},
    "code" => %{"code" => true}
  }
  @headers for n <- 1..6, into: %{}, do: {"h#{n}", n}
  @cells ~w(th td)
  @max_indent 8
  @max_ms 10_000

  @spec to_delta(String.t()) :: Delta.delta()
  def to_delta(markdown) do
    # The parser takes practically forever for some texts.
    task = Task.async(fn -> convert(markdown) end)

    case Task.yield(task, @max_ms) || Task.shutdown(task, :brutal_kill) do
      {:ok, document} -> document
      _ -> plain(markdown)
    end
  end

  @doc "Like `to_delta/1`, but without a time limit. Only for text that isn't from a visitor."
  @spec convert(String.t()) :: Delta.delta()
  def convert(markdown) do
    {_status, ast, _messages} = EarmarkParser.as_ast(markdown, gfm_tables: true)
    document = ast |> blocks(%{}) |> List.flatten() |> to_document()
    if Delta.valid?(document), do: document, else: plain(markdown)
  rescue
    # The parser has crashed on odd input before, and that must not lock people out.
    error ->
      Logger.warning("Markdown kept as plain text: #{Exception.message(error)}")
      plain(markdown)
  end

  @doc "A document with this text and no formatting."
  @spec plain(String.t()) :: Delta.delta()
  def plain(text) do
    text = String.replace(text, "\r\n", "\n")
    Delta.wrap([%{"insert" => if(String.ends_with?(text, "\n"), do: text, else: text <> "\n")}])
  end

  defp to_document([]), do: plain("")
  defp to_document(ops), do: Delta.compose([], ops)

  ## blocks, which end with a newline that has the format of the line

  defp blocks(nodes, line) do
    nodes
    |> Enum.chunk_by(&inline?/1)
    |> Enum.map(fn [first | _] = nodes ->
      if inline?(first), do: paragraph(nodes, line), else: Enum.map(nodes, &block(&1, line))
    end)
  end

  defp inline?(text) when is_binary(text), do: true
  defp inline?({tag, _, _, _}), do: is_map_key(@inline, tag) or tag in ~w(a img br span kbd)

  # A line is one thing only, so a heading in a list or quote is just a heading.
  defp block({tag, _, children, _}, _line) when is_map_key(@headers, tag),
    do: paragraph(children, %{"header" => @headers[tag]})

  defp block({"blockquote", _, children, _}, _line), do: blocks(children, %{"blockquote" => true})

  defp block({"pre", _, children, _}, _line) do
    for text <- children |> text() |> String.trim_trailing("\n") |> String.split("\n"),
        do: [insert(text, %{}), insert("\n", %{"code-block" => "plain"})]
  end

  defp block({"hr", _, _, _}, _line),
    do: [%{"insert" => %{"divider" => true}}, insert("\n", %{})]

  defp block({"tr", _, cells, _}, _line) do
    row = %{"table" => "row-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)}
    for {cell, _, children, _} when cell in @cells <- cells, do: paragraph(children, row)
  end

  defp block({list, _, items, _}, line) when list in ~w(ul ol) do
    indent = if line["list"], do: min(Map.get(line, "indent", 0) + 1, @max_indent), else: 0
    line = %{"list" => if(list == "ol", do: "ordered", else: "bullet")}
    line = if indent > 0, do: Map.put(line, "indent", indent), else: line
    for {"li", _, children, _} <- items, do: children |> item(line) |> then(&blocks_of_item/1)
  end

  defp block({:comment, _, _, _}, _line), do: []
  defp block({_tag, _, children, _}, line), do: blocks(children, line)

  defp blocks_of_item({children, line}), do: blocks(children, line)

  # To-do items are list items that start with a box.
  defp item([{"p", attributes, children, meta} | rest], line) do
    {children, line} = item(children, line)
    {[{"p", attributes, children, meta} | rest], line}
  end

  defp item([text | rest], line) when is_binary(text) do
    case String.trim_leading(text) do
      "[ ] " <> text ->
        {[text | rest], Map.put(line, "list", "unchecked")}

      "[" <> <<x, "] ", text::binary>> when x in ~c"xX" ->
        {[text | rest], Map.put(line, "list", "checked")}

      _ ->
        {[text | rest], line}
    end
  end

  defp item(children, line), do: {children, line}

  defp paragraph(nodes, line) do
    ops = nodes |> inline(%{}, line) |> List.flatten()
    if blank?(ops) and line == %{}, do: [], else: [ops, insert("\n", line)]
  end

  defp blank?(ops) do
    Enum.all?(ops, &(is_binary(&1["insert"]) and String.trim(&1["insert"]) == ""))
  end

  ## text within a line

  defp inline(nodes, format, line), do: Enum.map(nodes, &inline_node(&1, format, line))

  # A single line break doesn't mean anything in Markdown. The parser leaves some
  # characters escaped.
  defp inline_node(text, format, _line) when is_binary(text) do
    text
    |> String.replace(~r/\s*\n\s*/, " ")
    |> String.replace(~r/\\([<~|])/, "\\1")
    |> insert(format)
  end

  defp inline_node({"br", _, _, _}, _format, line), do: insert("\n", line)

  defp inline_node({"img", attributes, _, _}, _format, _line) do
    attributes = Map.new(attributes)
    image = %{"image" => attributes["src"]}
    alt = attributes["alt"] || ""

    cond do
      not Formats.valid_embed?(image) -> insert(alt, %{})
      alt == "" -> %{"insert" => image}
      true -> %{"insert" => image, "attributes" => %{"alt" => String.slice(alt, 0, 200)}}
    end
  end

  defp inline_node({"a", attributes, children, _}, format, line) do
    link = %{"link" => attributes |> Map.new() |> Map.get("href")}

    inline(
      children,
      if(Formats.valid?(link, false), do: Map.merge(format, link), else: format),
      line
    )
  end

  defp inline_node({:comment, _, _, _}, _format, _line), do: []

  defp inline_node({tag, _, children, _}, format, line),
    do: inline(children, Map.merge(format, Map.get(@inline, tag, %{})), line)

  defp text(nodes) when is_list(nodes), do: Enum.map_join(nodes, &text/1)
  defp text({_, _, children, _}), do: text(children)
  defp text(text) when is_binary(text), do: text

  defp insert("", _format), do: []
  defp insert(text, format) when format == %{}, do: %{"insert" => text}
  defp insert(text, format), do: %{"insert" => text, "attributes" => format}
end
