defmodule GoogleDocsClone.Design.Layer do
  @moduledoc """
  What a layer of a design can have. Published pages show these values to everyone, so
  nothing else gets into a design.
  """

  @types ~w(frame text rect ellipse image instance)
  @theme_path Path.join(__DIR__, "theme.json")
  @external_resource @theme_path
  @theme @theme_path |> File.read!() |> Jason.decode!()

  @pins ~w(start center end both)
  @sizings ~w(fixed hug fill)

  @values %{
    # Where it is. Layers without a parent are on the canvas itself.
    "parent" => :id,
    "order" => {:text, 1000},
    "name" => {:text, 100},
    "hidden" => :boolean,
    "locked" => :boolean,
    # How far it's from the side of its parent that it's pinned to, or from the center.
    # `x2` and `y2` are for the other side, when it's pinned to both.
    "x" => :number,
    "y" => :number,
    "x2" => :number,
    "y2" => :number,
    "px" => @pins,
    "py" => @pins,
    "w" => :size,
    "h" => :size,
    "sw" => @sizings,
    "sh" => @sizings,
    # How it looks
    "opacity" => {:between, 0, 1},
    "fill" => :color,
    "gradient" => :color,
    "angle" => {:between, 0, 360},
    "border" => :color,
    "borderWidth" => {:between, 0, 200},
    "radius" => {:between, 0, 2000},
    "shadow" => Map.keys(@theme["shadows"]),
    "link" => :link,
    "phone" => ["hide"],
    # Frames
    "layout" => ~w(free row column grid),
    "gap" => {:between, 0, 2000},
    "padX" => {:between, 0, 2000},
    "padY" => {:between, 0, 2000},
    "align" => ~w(start center end),
    "justify" => ~w(start center end between),
    "wrap" => :boolean,
    "columns" => {:integer, 1, 24},
    "clip" => :boolean,
    "stack" => ~w(phone tablet never),
    "part" => :boolean,
    # Text
    "font" => Map.keys(@theme["fonts"]),
    "size" => {:between, 1, 1000},
    "phoneSize" => {:between, 1, 1000},
    "weight" => {:integer, 100, 900},
    "color" => :color,
    "textAlign" => ~w(left center right),
    "lineHeight" => {:between, 0.5, 5},
    "spacing" => {:between, -20, 100},
    "tag" => ~w(h1 h2 h3),
    # Pictures
    "image" => :image,
    "fit" => ~w(cover contain),
    "alt" => {:text, 1000},
    # The part that an instance shows
    "of" => :id
  }

  # What an instance can have differently from its part, with "over:<layer>:<value>" as key.
  @own ~w(text fill gradient color image alt link hidden)

  # What a copy of a part can go without when the part has it, with "none" as value
  @optional ~w(sw sh fill gradient angle border borderWidth radius shadow opacity color link)

  def theme, do: @theme

  def optional?(key), do: key in @optional

  def valid_id?(id), do: is_binary(id) and id =~ ~r/\A[\w-]{1,40}\z/

  def valid?(%{"type" => type, "order" => _} = layer) when type in @types do
    {text, layer} = Map.pop(layer, "text", "")

    text?(text) and
      Enum.all?(layer, fn {key, value} -> key == "type" or valid_value?(key, value) end)
  end

  def valid?(_), do: false

  @doc "Whether these are values that a layer can get. `nil` removes one."
  def valid_values?(values),
    do: Enum.all?(values, fn {key, value} -> known?(key) and removable?(key, value) end)

  defp removable?(key, nil), do: key != "order"
  defp removable?(key, value), do: valid_value?(key, value)

  defp known?("over:" <> _ = key), do: override(key) != nil
  defp known?(key), do: is_map_key(@values, key)

  defp valid_value?("over:" <> _ = key, value) do
    case override(key) do
      nil -> false
      "text" -> text?(value)
      own -> valid_value?(own, value)
    end
  end

  defp valid_value?(key, "none") when key in @optional, do: true
  defp valid_value?(key, value), do: is_map_key(@values, key) and check(@values[key], value)

  defp override(key) do
    case Regex.run(~r/\Aover:[\w\/-]{1,400}:(\w+)\z/, key) do
      [_, own] when own in @own -> own
      _ -> nil
    end
  end

  defp check(:boolean, value), do: is_boolean(value)
  defp check(:id, value), do: valid_id?(value)
  defp check(:number, value), do: is_number(value) and abs(value) <= 1_000_000
  defp check(:size, value), do: check({:between, 0, 100_000}, value)
  defp check(:color, value), do: is_binary(value) and value =~ ~r/\A#([0-9a-f]{6}|[0-9a-f]{8})\z/
  defp check(:image, value), do: is_binary(value) and value =~ ~r"\A/images/[\w-]{1,40}\z"
  defp check({:text, max}, value), do: text?(value) and String.length(value) <= max
  defp check({:integer, min, max}, value), do: is_integer(value) and value in min..max
  defp check({:between, min, max}, value), do: is_number(value) and value >= min and value <= max
  defp check(options, value) when is_list(options), do: value in options

  # To a page of the design, a website, an email address or a phone number.
  defp check(:link, "page:" <> id), do: valid_id?(id)

  defp check(:link, value) do
    text?(value) and byte_size(value) <= 2000 and
      value =~ ~r/\A(https?:\/\/[^\s\/]|mailto:[^\s@]+@|tel:\+?[\d])\S*\z/i
  end

  defp text?(value),
    do: is_binary(value) and String.valid?(value) and not String.contains?(value, "\0")
end
