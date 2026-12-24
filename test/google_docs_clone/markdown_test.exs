defmodule GoogleDocsClone.MarkdownTest do
  use ExUnit.Case, async: true
  use ExUnitProperties

  alias GoogleDocsClone.{Delta, Markdown}

  test "converts everything the old preview could show" do
    assert lines("""
           # Trip *plan*

           Some **bold**, _italic_, ~~gone~~ and `code`
           on [one line](https://example.com "Title").

           > Quoted

           * Pack
             * Socks
           1. Go

           * [x] Done
           * [ ] To do

           ```bash
           cd ~

           ls
           ```

           ---

           ![A cat](https://example.com/cat.png)
           """) == [
             {["Trip ", {"plan", %{"italic" => true}}], %{"header" => 1}},
             {[
                "Some ",
                {"bold", %{"bold" => true}},
                ", ",
                {"italic", %{"italic" => true}},
                ", ",
                {"gone", %{"strike" => true}},
                " and ",
                {"code", %{"code" => true}},
                " on ",
                {"one line", %{"link" => "https://example.com"}},
                "."
              ], %{}},
             {["Quoted"], %{"blockquote" => true}},
             {["Pack"], %{"list" => "bullet"}},
             {["Socks"], %{"list" => "bullet", "indent" => 1}},
             {["Go"], %{"list" => "ordered"}},
             {["Done"], %{"list" => "checked"}},
             {["To do"], %{"list" => "unchecked"}},
             {["cd ~"], %{"code-block" => "plain"}},
             {[], %{"code-block" => "plain"}},
             {["ls"], %{"code-block" => "plain"}},
             {[%{"divider" => true}], %{}},
             {[{%{"image" => "https://example.com/cat.png"}, %{"alt" => "A cat"}}], %{}}
           ]
  end

  test "headings in lists and quotes are headings" do
    assert [
             {["Head"], %{"header" => 1}},
             {["Step"], %{"header" => 2}},
             {["Note"], %{"header" => 1}}
           ] =
             lines("- # Head\n\n1. ## Step\n\n> # Note")
  end

  test "text that takes forever to convert is kept as it is" do
    text = String.duplicate("_a**", 5000)
    assert Markdown.to_delta(text) == Markdown.plain(text)
  end

  test "converts tables" do
    assert [
             {["Name"], %{"table" => head}},
             {["ID"], %{"table" => head}},
             {["John"], %{"table" => row}},
             {["12"], %{"table" => row}}
           ] = lines("| Name | ID |\n| --- | --- |\n| John | 12 |\n")

    assert head != row
  end

  test "keeps the text of unsafe links, local links and HTML" do
    assert lines("[a](javascript:alert(1)) [b](file.txt)\n\n<kbd>Ctrl</kbd>\n") ==
             [{["a b"], %{}}, {["Ctrl"], %{}}]
  end

  test "an empty document has one empty line" do
    for markdown <- ["", "\n\n", "<!-- nothing -->"],
        do: assert(Markdown.to_delta(markdown) == Markdown.plain(""))
  end

  property "any text becomes a valid document" do
    piece =
      one_of([
        string(:printable, max_length: 6),
        member_of([
          "# ",
          "* ",
          "1. ",
          "> ",
          "\n",
          "\n\n",
          "    ",
          "```",
          "`",
          "**",
          "_",
          "|",
          "---"
        ]),
        member_of([
          "<b>",
          "</div>",
          "<details>",
          "<!--",
          "[x] ",
          "[a](b)",
          "![",
          "\r\n",
          "\\",
          "&lt;"
        ])
      ])

    check all(pieces <- list_of(piece, max_length: 25), max_runs: 500) do
      document = pieces |> Enum.join() |> Markdown.to_delta()
      assert Delta.valid?(document)
      assert Enum.all?(document["ops"], &is_map_key(&1, "insert"))
      assert List.last(document["ops"])["insert"] =~ ~r/\n\z/
    end
  end

  # The lines of a document as {text, format of the line}, to make it readable.
  defp lines(markdown) do
    {lines, []} =
      markdown
      |> Markdown.to_delta()
      |> Delta.ops()
      |> Enum.flat_map(fn
        %{"insert" => text} = op when is_binary(text) ->
          for part <- String.split(text, ~r/\n/, include_captures: true, trim: true),
              do: {part, Map.get(op, "attributes", %{})}

        op ->
          [{op["insert"], Map.get(op, "attributes", %{})}]
      end)
      |> Enum.reduce({[], []}, fn
        {"\n", format}, {lines, line} -> {[{Enum.reverse(line), format} | lines], []}
        {part, format}, {lines, line} when format == %{} -> {lines, [part | line]}
        part, {lines, line} -> {lines, [part | line]}
      end)

    Enum.reverse(lines)
  end
end
