defmodule GoogleDocsClone.Export do
  @moduledoc """
  Turns documents into files. A document is a list of lines, but other formats have
  lists, tables and code blocks of several lines, so `blocks/1` puts those together.
  """

  alias GoogleDocsClone.Delta
  alias GoogleDocsClone.Export.{HTML, Markdown, Word}
  alias GoogleDocsCloneWeb.Endpoint

  defmodule Line do
    @moduledoc "A line's own format, and its text and embeds as `{content, format}`."
    defstruct format: %{}, runs: []
  end

  @type block ::
          {:heading | :paragraph | :quote, %Line{}}
          | :divider
          | {:code, [%Line{}]}
          | {:table, [[%Line{}]]}
          | {:list, [%Line{}]}

  @types %{
    "markdown" => {".md", "text/markdown", Markdown},
    "html" => {".html", "text/html", HTML},
    "word" =>
      {".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", Word}
  }

  @doc """
  The name, content type and content of a file with this document, or nil for unknown
  formats. `images` are the uploaded pictures in it, by their path.
  """
  @spec file(String.t(), Delta.delta(), String.t(), %{String.t() => struct()}) ::
          %{name: String.t(), type: String.t(), content: iodata()} | nil
  def file(title, delta, format, images \\ %{}) do
    with {extension, type, module} <- @types[format] do
      content = module.file(title, delta, images)
      %{name: file_name(title) <> extension, type: type, content: content}
    end
  end

  @doc "Gives uploaded pictures an address that works outside of this app, except for `images`."
  def link_images(delta, images) do
    delta
    |> Delta.ops()
    |> Enum.map(fn
      %{"insert" => %{"image" => "/" <> _ = path}} = op when not is_map_key(images, path) ->
        %{op | "insert" => %{"image" => Endpoint.url() <> path}}

      op ->
        op
    end)
    |> Delta.wrap()
  end

  defp file_name(title) do
    title
    |> String.replace(~r/[\/\\:*?"<>|\x00-\x1f\s]+/, " ")
    |> String.trim(" ")
    |> String.trim_leading(".")
    |> String.slice(0, 100)
    |> then(&if &1 == "", do: "document", else: &1)
  end

  @doc "The first page of a document, roughly."
  @spec preview(Delta.delta()) :: Delta.delta()
  def preview(delta), do: delta |> Delta.ops() |> first_ops(30, 1500) |> Delta.wrap()

  defp first_ops([], _lines, _length), do: []
  defp first_ops(_ops, lines, length) when lines <= 0 or length <= 0, do: []

  defp first_ops([%{"insert" => text} = op | rest], lines, length) when is_binary(text) do
    text = String.slice(text, 0, length)

    case String.split(text, "\n", parts: lines + 1) do
      [_ | more] = parts when length(more) == lines ->
        [%{op | "insert" => parts |> Enum.drop(-1) |> Enum.map_join(&(&1 <> "\n"))}]

      [_ | more] ->
        [
          %{op | "insert" => text}
          | first_ops(rest, lines - length(more), length - String.length(text))
        ]
    end
  end

  defp first_ops([op | rest], lines, length), do: [op | first_ops(rest, lines, length - 1)]

  @spec blocks(Delta.delta()) :: [block()]
  def blocks(delta) do
    delta
    |> lines()
    |> Enum.chunk_by(&chunk/1)
    |> Enum.flat_map(fn [first | _] = lines ->
      case first.format do
        %{"table" => _} -> [{:table, Enum.chunk_by(lines, & &1.format["table"])}]
        %{"list" => _} -> [{:list, lines}]
        %{"code-block" => _} -> [{:code, lines}]
        %{"header" => _} -> Enum.map(lines, &{:heading, &1})
        %{"blockquote" => _} -> Enum.map(lines, &{:quote, &1})
        _ -> Enum.flat_map(lines, &paragraphs/1)
      end
    end)
  end

  # Neighbors with the same key belong together. A line has at most one of these.
  defp chunk(%{format: format}),
    do: Enum.find(~w(table list code-block header blockquote), &is_map_key(format, &1))

  @doc "List items as a tree of `{line, items_below}`, by how far they're indented."
  def nest([]), do: []

  def nest([line | rest]) do
    {below, others} = Enum.split_while(rest, &(indent(&1) > indent(line)))
    [{line, nest(below)} | nest(others)]
  end

  def indent(line), do: Map.get(line.format, "indent", 0)

  defp lines(delta) do
    {runs, lines} =
      for op <- Delta.ops(delta), reduce: {[], []} do
        acc -> add(op["insert"], Map.get(op, "attributes", %{}), acc)
      end

    lines = if runs == [], do: lines, else: [line(runs, %{}) | lines]
    Enum.reverse(lines)
  end

  defp add(embed, format, {runs, lines}) when is_map(embed), do: {[{embed, format} | runs], lines}

  defp add(text, format, acc) do
    [first | rest] = String.split(text, "\n")

    Enum.reduce(rest, add_text(first, format, acc), fn text, {runs, lines} ->
      add_text(text, format, {[], [line(runs, format) | lines]})
    end)
  end

  defp add_text("", _format, acc), do: acc
  defp add_text(text, format, {runs, lines}), do: {[{text, format} | runs], lines}

  defp line(runs, format), do: %Line{format: format, runs: Enum.reverse(runs)}

  defp paragraphs(line) do
    line.runs
    |> Enum.chunk_by(&divider?/1)
    |> Enum.flat_map(fn [run | _] = runs ->
      if divider?(run),
        do: Enum.map(runs, fn _ -> :divider end),
        else: [{:paragraph, %{line | runs: runs}}]
    end)
    |> then(&if &1 == [], do: [{:paragraph, line}], else: &1)
  end

  defp divider?({content, _format}), do: match?(%{"divider" => _}, content)
end
