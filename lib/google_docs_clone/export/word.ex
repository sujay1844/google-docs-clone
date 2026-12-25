defmodule GoogleDocsClone.Export.Word do
  @moduledoc """
  Documents as Word files, which are zip archives with XML in them. The elements inside
  of properties (`pPr` and `rPr`) have to be in the order of the standard, ECMA-376.
  """

  alias GoogleDocsClone.Export

  @word "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  @relations "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  @drawing "http://schemas.openxmlformats.org/drawingml/2006"
  @package "http://schemas.openxmlformats.org/package/2006"
  @content_type "application/vnd.openxmlformats-officedocument.wordprocessingml"
  @xml ~s(<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n)

  # How far each level of a list is indented, in twentieths of a point.
  @indent 720
  # The kinds of lists. Every numbered list gets its own copy, which starts from 1.
  @bullets %{"bullet" => 1, "unchecked" => 2, "checked" => 3}
  @first_ordered 4

  # Word can't show WebP pictures.
  @extensions %{"image/png" => "png", "image/jpeg" => "jpeg", "image/gif" => "gif"}
  # Between the margins of the page, in pixels
  @max_width 600
  # Word measures pictures in these.
  @units_per_pixel 9525

  def file(title, delta, images) do
    images = Map.filter(images, fn {_, image} -> is_map_key(@extensions, image.content_type) end)
    delta = Export.link_images(delta, images)
    {blocks, ordered_lists} = delta |> Export.blocks() |> number_lists()
    # Pictures that can't be in the file become links.
    links = blocks |> links() |> Map.drop(Map.keys(images))

    pictures =
      for {{url, image}, index} <- Enum.with_index(images, 1),
          into: %{},
          do: {url, {image, index}}

    targets = %{links: links, pictures: pictures}

    files = [
      {"[Content_Types].xml", content_types()},
      {"_rels/.rels", package_relations()},
      {"docProps/core.xml", core(title)},
      {"word/document.xml", document(blocks, targets)},
      {"word/_rels/document.xml.rels", document_relations(targets)},
      {"word/styles.xml", styles()},
      {"word/numbering.xml", numbering(ordered_lists)}
    ]

    files =
      for {name, xml} <- files,
          do: {String.to_charlist(name), IO.iodata_to_binary([@xml, xml])}

    media =
      for {_url, {image, _} = picture} <- pictures,
          do: {~c"word/#{media_name(picture)}", image.data}

    {:ok, {_name, archive}} = :zip.create(~c"document.docx", files ++ media, [:memory])
    archive
  end

  defp number_lists(blocks) do
    Enum.map_reduce(blocks, 0, fn
      {:list, lines}, count ->
        {items, count} = lines |> Export.nest() |> number_items(count)
        {{:list, items}, count}

      block, count ->
        {block, count}
    end)
  end

  # Gives every item the id of its kind of list.
  defp number_items(items, count) do
    items
    |> Enum.chunk_by(fn {line, _below} -> line.format["list"] == "ordered" end)
    |> Enum.flat_map_reduce(count, fn [{first, _} | _] = items, count ->
      {id, count} =
        if first.format["list"] == "ordered",
          do: {@first_ordered + count, count + 1},
          else: {nil, count}

      Enum.flat_map_reduce(items, count, fn {line, below}, count ->
        {below, count} = number_items(below, count)
        {[{line, id || @bullets[line.format["list"]]} | below], count}
      end)
    end)
  end

  defp links(blocks) do
    for(
      line <- Enum.flat_map(blocks, &lines/1),
      {content, format} <- line.runs,
      url = image(content) || format["link"],
      uniq: true,
      do: url
    )
    |> Enum.with_index(fn url, index -> {url, "link#{index}"} end)
    |> Map.new()
  end

  defp lines(:divider), do: []
  defp lines({:table, rows}), do: List.flatten(rows)
  defp lines({:list, items}), do: Enum.map(items, fn {line, _id} -> line end)
  defp lines({_, lines}), do: List.wrap(lines)

  defp image(%{"image" => url}), do: url
  defp image(_content), do: nil

  ## document

  defp document(blocks, links) do
    [
      ~s(<w:document xmlns:w="#{@word}" xmlns:r="#{@relations}"><w:body>),
      Enum.map(blocks, &block(&1, links)),
      # A4 with margins of an inch
      ~s(<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>),
      ~s(<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>),
      "</w:sectPr></w:body></w:document>"
    ]
  end

  defp block(:divider, _links) do
    ~s(<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>)
  end

  defp block({:heading, line}, links),
    do: paragraph(line, links, style: "Heading#{line.format["header"]}")

  defp block({:paragraph, line}, links), do: paragraph(line, links, [])
  defp block({:quote, line}, links), do: paragraph(line, links, style: "Quote")
  defp block({:code, lines}, links), do: Enum.map(lines, &paragraph(&1, links, style: "Code"))

  defp block({:list, items}, links),
    do: for({line, id} <- items, do: paragraph(line, links, list: id))

  defp block({:table, rows}, links) do
    borders =
      for side <- ~w(top left bottom right insideH insideV),
          do: ~s(<w:#{side} w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>)

    columns = rows |> Enum.map(&length/1) |> Enum.max()

    [
      ~s(<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>),
      borders,
      "</w:tblBorders></w:tblPr><w:tblGrid>",
      List.duplicate(~s(<w:gridCol w:w="#{div(9026, columns)}"/>), columns),
      "</w:tblGrid>",
      for cells <- rows do
        cells = for cell <- cells, do: ["<w:tc>", paragraph(cell, links, []), "</w:tc>"]
        ["<w:tr>", cells, "</w:tr>"]
      end,
      # Word joins tables that have nothing between them.
      "</w:tbl><w:p/>"
    ]
  end

  defp paragraph(line, links, opts) do
    level = Export.indent(line)

    properties = [
      if(style = opts[:style], do: ~s(<w:pStyle w:val="#{style}"/>)),
      if(list = opts[:list],
        do: ~s(<w:numPr><w:ilvl w:val="#{level}"/><w:numId w:val="#{list}"/></w:numPr>)
      ),
      if(level > 0 and !opts[:list], do: ~s(<w:ind w:left="#{level * @indent}"/>)),
      if(align = line.format["align"],
        do: ~s(<w:jc w:val="#{if align == "justify", do: "both", else: align}"/>)
      )
    ]

    ["<w:p>", properties("w:pPr", properties), Enum.map(line.runs, &run(&1, links)), "</w:p>"]
  end

  defp run({%{"image" => url}, format}, targets) do
    case targets.pictures do
      %{^url => picture} -> picture(picture, format)
      _ -> link(url, text(format["alt"] || "Picture", %{"link" => url}), targets)
    end
  end

  defp run({%{"divider" => _}, _format}, _links), do: []
  defp run({text, %{"link" => url} = format}, links), do: link(url, text(text, format), links)
  defp run({text, format}, _links), do: text(text, format)

  defp link(url, run, targets),
    do: [~s(<w:hyperlink r:id="#{targets.links[url]}">), run, "</w:hyperlink>"]

  defp picture({image, index}, format) do
    width = if format["width"], do: String.to_integer(format["width"]), else: image.width
    width = min(width, @max_width)

    size =
      ~s(cx="#{width * @units_per_pixel}" cy="#{round(width * image.height / image.width * @units_per_pixel)}")

    [
      ~s(<w:r><w:drawing><wp:inline xmlns:wp="#{@drawing}/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">),
      ~s(<wp:extent #{size}/><wp:docPr id="#{index}" name="Picture #{index}" descr="),
      escape(format["alt"] || ""),
      ~s("/><a:graphic xmlns:a="#{@drawing}/main"><a:graphicData uri="#{@drawing}/picture"><pic:pic xmlns:pic="#{@drawing}/picture">),
      ~s(<pic:nvPicPr><pic:cNvPr id="#{index}" name="Picture #{index}"/><pic:cNvPicPr/></pic:nvPicPr>),
      ~s(<pic:blipFill><a:blip r:embed="picture#{index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>),
      ~s(<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext #{size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>),
      "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
    ]
  end

  defp media_name({image, index}), do: "media/picture#{index}.#{@extensions[image.content_type]}"

  defp text(text, format) do
    properties = [
      if(format["code"],
        do: ~s(<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>)
      ),
      if(format["bold"], do: "<w:b/>"),
      if(format["italic"], do: "<w:i/>"),
      if(format["strike"], do: "<w:strike/>"),
      if(color = format["color"] || (format["link"] && "#1D4ED8"),
        do: ~s(<w:color w:val="#{hex(color)}"/>)
      ),
      if(format["underline"] || format["link"], do: ~s(<w:u w:val="single"/>)),
      if(background = format["background"] || (format["code"] && "#F1F5F9"),
        do: ~s(<w:shd w:val="clear" w:color="auto" w:fill="#{hex(background)}"/>)
      )
    ]

    content =
      text
      |> String.split("\t")
      |> Enum.map(&[~s(<w:t xml:space="preserve">), escape(&1), "</w:t>"])
      |> Enum.intersperse("<w:tab/>")

    ["<w:r>", properties("w:rPr", properties), content, "</w:r>"]
  end

  defp properties(tag, properties) do
    case Enum.filter(properties, & &1) do
      [] -> []
      properties -> ["<", tag, ">", properties, "</", tag, ">"]
    end
  end

  defp hex("#" <> color), do: String.upcase(color)

  # XML can't have most control characters, not even escaped.
  defp escape(text) do
    text
    |> String.replace(~r/[\x00-\x08\x0b\x0c\x0e-\x1f\x{fffe}\x{ffff}]/u, "")
    |> Plug.HTML.html_escape_to_iodata()
  end

  ## the other parts

  defp content_types do
    [
      ~s(<Types xmlns="#{@package}/content-types">),
      ~s(<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>),
      ~s(<Default Extension="xml" ContentType="application/xml"/>),
      for(
        {type, extension} <- @extensions,
        do: ~s(<Default Extension="#{extension}" ContentType="#{type}"/>)
      ),
      ~s(<Override PartName="/word/document.xml" ContentType="#{@content_type}.document.main+xml"/>),
      ~s(<Override PartName="/word/styles.xml" ContentType="#{@content_type}.styles+xml"/>),
      ~s(<Override PartName="/word/numbering.xml" ContentType="#{@content_type}.numbering+xml"/>),
      ~s(<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>),
      "</Types>"
    ]
  end

  defp package_relations do
    relationships([
      ~s(<Relationship Id="document" Type="#{@relations}/officeDocument" Target="word/document.xml"/>),
      ~s(<Relationship Id="core" Type="#{@package}/relationships/metadata/core-properties" Target="docProps/core.xml"/>)
    ])
  end

  defp document_relations(%{links: links, pictures: pictures}) do
    relationships([
      ~s(<Relationship Id="styles" Type="#{@relations}/styles" Target="styles.xml"/>),
      ~s(<Relationship Id="numbering" Type="#{@relations}/numbering" Target="numbering.xml"/>),
      for {_url, {_, index} = picture} <- pictures do
        ~s(<Relationship Id="picture#{index}" Type="#{@relations}/image" Target="#{media_name(picture)}"/>)
      end,
      for {url, id} <- links do
        [
          ~s(<Relationship Id="#{id}" Type="#{@relations}/hyperlink" Target="),
          escape(url),
          ~s(" TargetMode="External"/>)
        ]
      end
    ])
  end

  defp relationships(relationships),
    do: [~s(<Relationships xmlns="#{@package}/relationships">), relationships, "</Relationships>"]

  defp core(title) do
    [
      ~s(<cp:coreProperties xmlns:cp="#{@package}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>),
      escape(title),
      "</dc:title></cp:coreProperties>"
    ]
  end

  defp styles do
    headings =
      for {size, level} <- Enum.with_index([44, 36, 30, 26, 24, 22], 1) do
        style("Heading#{level}", "heading #{level}", [
          ~s(<w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="#{level - 1}"/></w:pPr>),
          ~s(<w:rPr><w:b/><w:sz w:val="#{size}"/></w:rPr>)
        ])
      end

    [
      ~s(<w:styles xmlns:w="#{@word}"><w:docDefaults><w:rPrDefault><w:rPr>),
      ~s(<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>),
      ~s(<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>),
      ~s(<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>),
      headings,
      style(
        "Quote",
        "Quote",
        ~s(<w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="CBD5E1"/></w:pBdr><w:ind w:left="300"/></w:pPr><w:rPr><w:color w:val="334155"/></w:rPr>)
      ),
      style(
        "Code",
        "Code",
        ~s(<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:spacing w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr>)
      ),
      "</w:styles>"
    ]
  end

  defp style(id, name, properties) do
    [
      ~s(<w:style w:type="paragraph" w:styleId="#{id}"><w:name w:val="#{name}"/><w:basedOn w:val="Normal"/><w:qFormat/>),
      properties,
      "</w:style>"
    ]
  end

  defp numbering(ordered_lists) do
    bullets = [{1, "•"}, {2, "☐"}, {3, "☑"}]
    ordered = Enum.take(Stream.iterate(@first_ordered, &(&1 + 1)), ordered_lists)

    [
      ~s(<w:numbering xmlns:w="#{@word}">),
      for({id, bullet} <- bullets, do: numbering(id, fn _level -> {"bullet", bullet} end)),
      numbering(@first_ordered, fn level ->
        {Enum.at(~w(decimal lowerLetter lowerRoman), rem(level, 3)), "%#{level + 1}."}
      end),
      for(
        {id, _} <- bullets,
        do: ~s(<w:num w:numId="#{id}"><w:abstractNumId w:val="#{id}"/></w:num>)
      ),
      for id <- ordered do
        restart =
          for level <- 0..8,
              do:
                ~s(<w:lvlOverride w:ilvl="#{level}"><w:startOverride w:val="1"/></w:lvlOverride>)

        [
          ~s(<w:num w:numId="#{id}"><w:abstractNumId w:val="#{@first_ordered}"/>),
          restart,
          "</w:num>"
        ]
      end,
      "</w:numbering>"
    ]
  end

  defp numbering(id, format) do
    levels =
      for level <- 0..8 do
        {name, text} = format.(level)

        [
          ~s(<w:lvl w:ilvl="#{level}"><w:start w:val="1"/><w:numFmt w:val="#{name}"/><w:lvlText w:val="#{text}"/><w:lvlJc w:val="left"/>),
          ~s(<w:pPr><w:ind w:left="#{(level + 1) * @indent}" w:hanging="360"/></w:pPr></w:lvl>)
        ]
      end

    [
      ~s(<w:abstractNum w:abstractNumId="#{id}"><w:multiLevelType w:val="hybridMultilevel"/>),
      levels,
      "</w:abstractNum>"
    ]
  end
end
