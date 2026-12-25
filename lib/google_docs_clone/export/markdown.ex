defmodule GoogleDocsClone.Export.Markdown do
  @moduledoc "Documents as Markdown. It has no colors, underlines or alignment, so those are lost."

  alias GoogleDocsClone.Export
  alias GoogleDocsCloneWeb.Endpoint

  # In the order they're nested, so that a format goes on when one inside of it changes.
  @marks [{"bold", "**"}, {"italic", "*"}, {"strike", "~~"}]

  def file(_title, delta, images) do
    delta
    |> Export.map_images(&if(is_map_key(images, &1), do: Endpoint.url() <> &1, else: &1))
    |> render()
  end

  def render(delta) do
    delta
    |> Export.blocks()
    |> Enum.map(&block/1)
    |> Enum.reject(&(&1 == ""))
    |> Enum.map_intersperse("\n\n", & &1)
    |> then(&[&1, "\n"])
    |> IO.iodata_to_binary()
  end

  defp block(:divider), do: "---"

  defp block({:heading, line}),
    do: String.trim_trailing(String.duplicate("#", line.format["header"]) <> " " <> runs(line))

  defp block({:paragraph, line}), do: line |> runs() |> escape_start()
  defp block({:quote, line}), do: String.trim_trailing("> " <> escape_start(runs(line)))

  defp block({:code, lines}) do
    code = Enum.map_join(lines, "\n", &text/1)
    fence = fence(code, 3)
    fence <> "\n" <> code <> "\n" <> fence
  end

  defp block({:table, [header | rows]}) do
    divider = "|" <> String.duplicate(" --- |", length(header))
    Enum.join([row(header), divider | Enum.map(rows, &row/1)], "\n")
  end

  defp block({:list, lines}) do
    lines
    |> Export.nest()
    |> Enum.chunk_by(fn {line, _} -> kind(line) end)
    |> Enum.map_join("\n\n", &items(&1, ""))
  end

  defp kind(%{format: %{"list" => list}}) when list in ~w(checked unchecked), do: "to-do"
  defp kind(line), do: line.format["list"]

  defp row(cells), do: "| " <> Enum.map_join(cells, " | ", &runs/1) <> " |"

  defp items(items, indent) do
    items
    |> Enum.map_reduce(0, fn {line, below}, number ->
      {marker, number} = marker(line.format["list"], number)
      # What's below an item starts where its text does.
      width = if line.format["list"] == "ordered", do: String.length(marker), else: 2
      text = String.trim_trailing(indent <> marker <> escape_start(runs(line)))
      below = if below == [], do: [], else: ["\n", items(below, indent <> spaces(width))]
      {[text, below], number}
    end)
    |> elem(0)
    |> Enum.intersperse("\n")
    |> IO.iodata_to_binary()
  end

  defp marker("ordered", number), do: {"#{number + 1}. ", number + 1}
  defp marker("checked", _number), do: {"- [x] ", 0}
  defp marker("unchecked", _number), do: {"- [ ] ", 0}
  defp marker("bullet", _number), do: {"- ", 0}

  defp spaces(n), do: String.duplicate(" ", n)

  ## text within a line

  defp runs(line) do
    {text, open} =
      line.runs
      |> Enum.map(fn {content, format} -> {with_alt(content, format), marks(format)} end)
      |> move_spaces_out()
      |> Enum.reduce({"", []}, fn {content, marks}, {text, open} ->
        same = common_start(open, marks)
        kept = length(same)
        change = close(Enum.drop(open, kept)) <> open(Enum.drop(marks, kept))
        {text <> change <> content(content, marks), marks}
      end)

    text <> close(open)
  end

  defp with_alt(%{"image" => _} = image, format), do: Map.put(image, "alt", format["alt"] || "")
  defp with_alt(content, _format), do: content

  defp marks(format) do
    link = if format["link"], do: [{:link, format["link"]}], else: []
    marks = for {name, mark} <- @marks, format[name], do: mark
    link ++ marks ++ if(format["code"], do: [:code], else: [])
  end

  # Marks only work when they touch the text: "**a **b" isn't bold.
  defp move_spaces_out(runs) do
    pieces = Enum.flat_map(runs, &split_spaces/1)
    before = [[] | Enum.map(pieces, &marks_of/1)]
    next = pieces |> Enum.drop(1) |> Enum.map(&marks_of/1) |> Kernel.++([[]])

    Enum.zip_with([pieces, before, next], fn
      [{:spaces, text, _marks}, before, next] -> {text, common_start(before, next)}
      [piece, _before, _next] -> piece
    end)
  end

  defp split_spaces({text, marks}) when is_binary(text) do
    if :code in marks do
      [{text, marks}]
    else
      [_, leading, middle, trailing] = Regex.run(~r/\A(\s*)(.*?)(\s*)\z/su, text)

      Enum.reject(
        [{:spaces, leading, marks}, {middle, marks}, {:spaces, trailing, marks}],
        &(elem(&1, tuple_size(&1) - 2) == "")
      )
    end
  end

  defp split_spaces(run), do: [run]

  defp marks_of(piece), do: elem(piece, tuple_size(piece) - 1)

  defp common_start([mark | a], [mark | b]), do: [mark | common_start(a, b)]
  defp common_start(_a, _b), do: []

  defp open(marks) do
    Enum.map_join(marks, fn
      {:link, _url} -> "["
      :code -> ""
      mark -> mark
    end)
  end

  defp close(marks) do
    marks
    |> Enum.reverse()
    |> Enum.map_join(fn
      {:link, url} -> "](" <> escape_url(url) <> ")"
      :code -> ""
      mark -> mark
    end)
  end

  defp content(%{"divider" => _}, _marks), do: ""

  defp content(%{"image" => url, "alt" => alt}, _marks),
    do: "![" <> escape(alt) <> "](" <> escape_url(url) <> ")"

  defp content(text, marks) do
    cond do
      :code not in marks -> escape(text)
      text =~ "`" -> fence(text, 1) <> " " <> text <> " " <> fence(text, 1)
      true -> "`" <> text <> "`"
    end
  end

  defp text(line), do: for({text, _} when is_binary(text) <- line.runs, into: "", do: text)

  # More backticks than there are in the code.
  defp fence(code, least) do
    longest = ~r/`+/ |> Regex.scan(code) |> Enum.map(fn [run] -> String.length(run) end)
    String.duplicate("`", Enum.max([least - 1 | longest]) + 1)
  end

  defp escape(text), do: String.replace(text, ~r/[\\`*_\[\]<~|]/, "\\\\\\0")

  defp escape_url(url),
    do: String.replace(url, ["(", ")", "<", ">", "\\"], &("%" <> Base.encode16(&1)))

  # Text that would start a heading, quote or list.
  defp escape_start(text) do
    text
    |> String.replace(~r/\A(\s*)(#{"#"}{1,6}(?=\s|\z)|>|[-+](?=\s|\z)|-{3,}|={3,})/, "\\1\\\\\\2")
    |> String.replace(~r/\A(\s*\d+)([.)])(?=\s|\z)/, "\\1\\\\\\2")
  end
end
