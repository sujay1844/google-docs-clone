defmodule GoogleDocsClone.Design.Style do
  @moduledoc """
  How a layer looks on a web page. The editor has the same in style.js, so that a design
  looks the way it does when it's published. What changes on small screens is in design.css.
  """

  alias GoogleDocsClone.Design.Layer

  @text %{
    "font" => "inter",
    "size" => 16,
    "weight" => 400,
    "color" => "#0f172a",
    "textAlign" => "left",
    "lineHeight" => 1.4,
    "spacing" => 0
  }
  @page_padding 20
  @flow ~w(row column grid)
  @align %{
    "start" => "flex-start",
    "center" => "center",
    "end" => "flex-end",
    "between" => "space-between"
  }
  @x %{size: "w", kind: "sw", pin: "px", start: "left", end: "right", offset: "x", other: "x2"}
  @y %{size: "h", kind: "sh", pin: "py", start: "top", end: "bottom", offset: "y", other: "y2"}

  def layout(%{"type" => "frame"} = layer), do: layer["layout"] || "free"
  def layout(_layer), do: nil

  @doc "`place` is the layout of the frame that a layer is in, or nil on the canvas."
  def style(layer, place, order \\ 0) do
    [
      if(place == "free", do: position(layer), else: []),
      size(layer, :x, place),
      size(layer, :y, place),
      arrangement(layer),
      words(layer),
      look(layer),
      if(place == "free" and order > 0, do: [{"--order", "#{order}"}], else: [])
    ]
    |> Enum.concat()
    |> Enum.map_join(";", fn {name, value} -> "#{name}:#{value}" end)
  end

  def classes(layer, place) do
    layout = layout(layer)
    stack = layer["stack"] || if(layout == "free", do: "never", else: "phone")

    [
      "layer",
      layer["type"],
      layout,
      if(layout not in [nil, "column"] and stack != "never", do: "stack-" <> stack),
      if(sizing(layer, :x, place) == "fill", do: "fill"),
      if(layer["phone"] == "hide", do: "hide-phone"),
      if(layer["type"] == "text" and phone_size(layer) != (layer["size"] || @text["size"]),
        do: "shrink"
      ),
      if(layout in @flow and (layer["padX"] || 0) > @page_padding, do: "narrow")
    ]
    |> Enum.filter(& &1)
    |> Enum.join(" ")
  end

  @doc "Which one each of a frame's layers is from the top, for when it becomes a column."
  def reading_order(frame, children) do
    children
    |> Enum.with_index()
    |> Enum.sort_by(fn {%{layer: layer}, index} ->
      {top(layer, frame["h"] || 100), layer["x"] || 0, index}
    end)
    |> Enum.with_index(fn {_, index}, order -> {index, order} end)
    |> Enum.sort()
    |> Enum.map(&elem(&1, 1))
  end

  defp top(layer, height) do
    {y, h} = {layer["y"] || 0, layer["h"] || 0}

    case layer["py"] do
      "center" -> height / 2 + y - h / 2
      "end" -> height - y - h
      _ -> y
    end
  end

  defp axis(:x), do: @x
  defp axis(:y), do: @y

  defp sizing(layer, axis, place) do
    case layer[axis(axis).kind] || "fixed" do
      "fill" when place not in @flow -> "fixed"
      "hug" -> if layer["type"] == "text" or layout(layer) in @flow, do: "hug", else: "fixed"
      kind -> kind
    end
  end

  defp position(layer) do
    {css, shift} =
      Enum.map_reduce([@x, @y], [], fn axis, shift ->
        at = layer[axis.offset] || 0

        case layer[axis.pin] || "start" do
          "center" ->
            {[{axis.start, "calc(50% + #{px(at)})"}], ["-50%" | shift]}

          "end" ->
            {[{axis.end, px(at)}], ["0" | shift]}

          "both" ->
            {[{axis.start, px(at)}, {axis.end, px(layer[axis.other] || 0)}], ["0" | shift]}

          "start" ->
            {[{axis.start, px(at)}], ["0" | shift]}
        end
      end)

    translate =
      if "-50%" in shift, do: [{"translate", shift |> Enum.reverse() |> Enum.join(" ")}], else: []

    [{"position", "absolute"}] ++ Enum.concat(css) ++ translate
  end

  defp size(layer, axis, place) do
    main? = place == if(axis == :x, do: "row", else: "column")

    if place == "free" and layer[axis(axis).pin] == "both",
      do: [],
      else: size(sizing(layer, axis, place), axis, main?, place in @flow, layer)
  end

  defp size("fill", :x, true, _, _), do: [{"flex", "1 1 0"}, {"min-width", "0"}]
  defp size("fill", :y, true, _, _), do: [{"flex", "1 1 0"}, {"min-height", "0"}]
  defp size("fill", :x, _, _, _), do: [{"width", "100%"}]
  defp size("fill", :y, _, _, _), do: [{"align-self", "stretch"}]
  defp size("hug", :y, _, _, _), do: []
  defp size("hug", :x, _, false, _), do: [{"width", "max-content"}]

  defp size("hug", :x, main?, true, _) do
    [{"width", "fit-content"}, {"max-width", "100%"}] ++
      if(main?, do: [{"min-width", "0"}], else: [])
  end

  defp size("fixed", axis, main?, flow?, layer) do
    name = if axis == :x, do: "width", else: "height"

    [{name, px(layer[axis(axis).size] || 100)}] ++
      if(main?, do: [{"flex", "none"}], else: []) ++
      if(axis == :x and flow?, do: [{"max-width", "100%"}], else: [])
  end

  defp arrangement(layer), do: arrangement(layout(layer), layer)

  defp arrangement(layout, layer) when layout in @flow do
    pad_x = layer["padX"] || 0
    justify = layer["justify"] || "start"

    display =
      if layout == "grid",
        do: [{"display", "grid"}],
        else: [{"display", "flex"}, {"flex-direction", layout}]

    lines =
      if layout == "grid",
        do: [{"grid-template-columns", "repeat(#{layer["columns"] || 2}, minmax(0, 1fr))"}],
        else:
          [{"justify-content", @align[justify]}] ++
            if(layer["wrap"], do: [{"flex-wrap", "wrap"}], else: [])

    stacked = if justify == "between", do: "start", else: justify

    display ++
      [
        {"gap", px(layer["gap"] || 0)},
        {"padding", "#{px(layer["padY"] || 0)} #{px(pad_x)}"},
        {"align-items", @align[layer["align"] || "start"]}
      ] ++
      lines ++
      if(pad_x > @page_padding, do: [{"--phone-pad", px(@page_padding)}], else: []) ++
      if(layout == "row", do: [{"--stacked-align", @align[stacked]}], else: [])
  end

  defp arrangement(_layout, _layer), do: []

  defp words(%{"type" => "text"} = layer) do
    text = Map.merge(@text, layer)
    [_name, family] = Layer.theme()["fonts"][text["font"]]
    phone_size = phone_size(layer)

    [
      {"font-family", family},
      {"font-size", px(text["size"])},
      {"font-weight", number(text["weight"])},
      {"line-height", number(text["lineHeight"])},
      {"color", text["color"]}
    ] ++
      if(text["textAlign"] != "left", do: [{"text-align", text["textAlign"]}], else: []) ++
      if(text["spacing"] != 0, do: [{"letter-spacing", px(text["spacing"])}], else: []) ++
      if(phone_size != text["size"], do: [{"--phone-size", px(phone_size)}], else: [])
  end

  defp words(_layer), do: []

  defp phone_size(layer) do
    size = layer["size"] || @text["size"]
    layer["phoneSize"] || if(size > 28, do: round(28 + (size - 28) / 3), else: size)
  end

  defp look(layer) do
    {fill, width} = {layer["fill"], layer["borderWidth"] || 1}

    background =
      cond do
        fill && layer["gradient"] ->
          angle = number(layer["angle"] || 180)
          [{"background", "linear-gradient(#{angle}deg, #{fill}, #{layer["gradient"]})"}]

        fill ->
          [{"background", fill}]

        true ->
          []
      end

    outline =
      if layer["border"] && width > 0,
        do: [{"outline", "#{px(width)} solid #{layer["border"]}"}, {"outline-offset", px(-width)}],
        else: []

    radius =
      cond do
        layer["type"] == "ellipse" -> [{"border-radius", "50%"}]
        (layer["radius"] || 0) > 0 -> [{"border-radius", px(layer["radius"])}]
        true -> []
      end

    shadow = Layer.theme()["shadows"][layer["shadow"]]
    opacity = layer["opacity"] || 1

    background ++
      outline ++
      radius ++
      if(shadow, do: [{"box-shadow", shadow}], else: []) ++
      if(opacity != 1, do: [{"opacity", number(opacity)}], else: []) ++
      if(layer["type"] == "frame" and layer["clip"], do: [{"overflow", "clip"}], else: []) ++
      if(layer["type"] == "image" and layer["fit"] == "contain",
        do: [{"object-fit", "contain"}],
        else: []
      )
  end

  defp px(value), do: number(value) <> "px"

  # The way JavaScript writes numbers
  defp number(value) when is_integer(value), do: Integer.to_string(value)

  defp number(value) do
    hundredths = floor(value * 100 + 0.5)

    if rem(hundredths, 100) == 0,
      do: hundredths |> div(100) |> Integer.to_string(),
      else: (hundredths / 100) |> Float.to_string()
  end
end
