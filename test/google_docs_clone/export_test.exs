# Parses XML. It comes with Erlang, but the app doesn't use it.
Mix.ensure_application!(:xmerl)

defmodule GoogleDocsClone.ExportTest do
  use ExUnit.Case, async: true

  alias GoogleDocsClone.{Delta, Export, Markdown}

  defp document(ops) do
    Delta.wrap(
      for op <- ops do
        case op do
          {content, format} -> %{"insert" => content, "attributes" => format}
          content -> %{"insert" => content}
        end
      end
    )
  end

  defp markdown(delta), do: Export.Markdown.render(delta)
  defp html(delta), do: delta |> Export.HTML.render() |> IO.iodata_to_binary()

  @everything """
  # The plan

  Some **bold *and italic* text**, ~~struck~~, `code` and [a **link**](https://example.com/a?b=1).

  ## Lists

  - One
  - Two
    - Deeper
      1. First
      2. Second
  - Three

  1. First
  2. Second

  - [ ] Open
  - [x] Done

  > Someone said this

  ```
  def hello do
    "<b>#world</b>"
  end
  ```

  | Name | Amount |
  | --- | --- |
  | Tea | 2 *cups* |
  | Milk | |

  ---

  ![A cat](https://example.com/cat.png)
  """

  test "Markdown stays the same after importing and exporting" do
    # Between these there's an empty line, which Markdown doesn't have.
    expected = String.replace(@everything, "| Milk | |", "| Milk |  |")
    assert @everything |> Markdown.to_delta() |> markdown() == expected
  end

  test "exported Markdown is read back as the same document" do
    for text <- [
          "1. not a list",
          "# not a heading",
          "- not a list",
          "> not a quote",
          "---",
          "2 * 3 * 4 and snake_case_name",
          "[x](y) <b>tag</b> `tick` ~~no~~",
          "back\\slash and *stars*",
          "a | b",
          "+ plus"
        ] do
      delta = document([text <> "\n"])
      assert delta |> markdown() |> Markdown.to_delta() == delta, text
    end
  end

  test "spaces at the edge of bold text go outside of it" do
    delta = document(["a", {" b ", %{"bold" => true}}, {"c ", %{"italic" => true}}, "d\n"])
    assert markdown(delta) == "a **b** *c* d\n"

    delta =
      document([{"a ", %{"bold" => true}}, {"b", %{"bold" => true, "italic" => true}}, "\n"])

    assert markdown(delta) == "**a *b***\n"
  end

  test "code with backticks gets longer marks" do
    assert markdown(document([{"a`b", %{"code" => true}}, "\n"])) == "`` a`b ``\n"
    code = document(["```", {"\n", %{"code-block" => "plain"}}])
    assert markdown(code) == "````\n```\n````\n"
  end

  test "HTML has the same content" do
    html = @everything |> Markdown.to_delta() |> html()
    assert html =~ "<h1>The plan</h1>"

    assert html =~
             "<strong>bold </strong><strong><em>and italic</em></strong><strong> text</strong>"

    assert html =~ ~s(<ul><li>One</li><li>Two<ul><li>Deeper<ol><li>First</li><li>Second</li></ol>)
    assert html =~ ~s(<ul class="to-do"><li><input type="checkbox" disabled> Open</li>)
    assert html =~ "&lt;b&gt;#world&lt;/b&gt;"
    assert html =~ "<tr><td>Name</td><td>Amount</td></tr>"
    assert html =~ ~s(<img loading="lazy" src="https://example.com/cat.png" alt="A cat">)
  end

  test "text in a document can't become HTML" do
    evil = ~s["><script>alert(1)</script>]

    delta =
      document([
        evil,
        {evil, %{"link" => "https://example.com/" <> evil, "color" => "#ff0000"}},
        {%{"image" => "https://example.com/" <> evil}, %{"alt" => evil}},
        {"\n", %{"align" => "center"}}
      ])

    refute html(delta) =~ "<script>"
    refute IO.iodata_to_binary(Export.HTML.file(evil, delta, %{})) =~ "<script>"
    refute delta |> Export.HTML.render(links: false) |> IO.iodata_to_binary() =~ "<a "
  end

  test "Word files are archives of valid XML" do
    delta = Markdown.to_delta(@everything)
    delta = Delta.compose(document(["Tab\there & <there>\x01\n"]), delta)
    %{name: name, content: archive} = Export.file("A/B: \"C\" & D", delta, "word")
    assert name == "A B C & D.docx"

    {:ok, files} = :zip.unzip(archive, [:memory])
    files = Map.new(files, fn {name, xml} -> {to_string(name), xml} end)
    for {_name, xml} <- files, do: xml |> :binary.bin_to_list() |> :xmerl_scan.string(quiet: true)

    document = files["word/document.xml"]
    assert document =~ "Tab</w:t><w:tab/>"
    assert document =~ "here &amp; &lt;there&gt;</w:t>"
    for text <- ~w(bold Deeper Tea), do: assert(document =~ text)
    assert files["word/_rels/document.xml.rels"] =~ "https://example.com/a?b=1"
  end

  test "files have the uploaded pictures in them" do
    delta =
      document([
        {%{"image" => "/images/a"}, %{"alt" => "A \"cat\"", "width" => "300"}},
        %{"image" => "/images/a"},
        %{"image" => "/images/b"},
        "\n"
      ])

    image = %{content_type: "image/png", width: 1200, height: 800, data: "PNG"}
    images = %{"/images/a" => image, "/images/b" => %{image | content_type: "image/webp"}}
    file = &(Export.file("a", delta, &1, images).content |> IO.iodata_to_binary())

    assert file.("html") =~
             ~s(src="data:image/png;base64,UE5H" alt="A &quot;cat&quot;" width="300")

    assert file.("markdown") =~ ~r"^!\[A \"cat\"\]\(http.+/images/a\)"

    {:ok, files} = :zip.unzip(file.("word"), [:memory])
    files = Map.new(files, fn {name, content} -> {to_string(name), content} end)
    assert files["word/media/picture1.png"] == "PNG"
    refute is_map_key(files, "word/media/picture2.webp")
    assert files["word/_rels/document.xml.rels"] =~ ~r"Target=.http[^ ]+/images/b"
    document = files["word/document.xml"]
    document |> :binary.bin_to_list() |> :xmerl_scan.string(quiet: true)
    assert document =~ ~s(cx="2857500" cy="1905000")
    # As wide as the page
    assert document =~ ~s(cx="5715000" cy="3810000")
    assert document =~ "<w:hyperlink"
  end

  test "a picture that's in a document many times doesn't make a huge file" do
    delta = document(List.duplicate(%{"image" => "/images/a"}, 100) ++ ["\n"])

    image = %{
      content_type: "image/png",
      width: 1,
      height: 1,
      data: String.duplicate("a", 5_000_000)
    }

    file = Export.file("a", delta, "html", %{"/images/a" => image}).content
    assert IO.iodata_length(file) < 34_000_000

    assert file |> IO.iodata_to_binary() |> String.split(~r"src=.http[^ ]+/images/a") |> length() ==
             96
  end

  test "an empty or unnamed document can be exported too" do
    for format <- ~w(markdown html word) do
      assert %{name: "document." <> _} = Export.file(" ", document(["\n"]), format)
    end

    assert Export.file("a", document(["\n"]), "pdf") == nil
  end
end
