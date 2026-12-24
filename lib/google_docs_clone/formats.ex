defmodule GoogleDocsClone.Formats do
  @moduledoc """
  The formatting that documents can have. Deltas come from the browser, so this is
  also what keeps unsafe links and styles out of documents.
  """

  @line_types ~w(header list blockquote code-block table)
  @switches ~w(bold italic underline strike code blockquote)
  @lists ~w(ordered bullet checked unchecked)
  @alignments ~w(center right justify)
  @color ~r/\A#[0-9a-f]{6}\z/
  @row ~r/\Arow-[a-z0-9]{1,8}\z/
  @image ~r/\A(https?:\/\/|\/images\/)[^\s\x00-\x1f]+\z/i
  @link ~r/\A(https?:\/\/|mailto:)[^\s\x00-\x1f]+\z/i
  @max_link_length 2000
  @max_alt_length 200

  @doc """
  Splits `attributes` into what they do to the type of a line and the others. A line has
  one type at a time, so setting one replaces another. The browser does the same, see
  line_types.js.
  """
  @spec split_line_type(map()) :: {map() | :none | :unchanged, map()}
  def split_line_type(attributes) do
    {types, others} = Map.split(attributes, @line_types)

    case Enum.find(types, fn {_, value} -> value != nil end) do
      {type, value} -> {%{type => value}, others}
      nil -> {if(types == %{}, do: :unchanged, else: :none), others}
    end
  end

  @doc "The attributes that remove any line type."
  def no_line_type, do: Map.from_keys(@line_types, nil)

  @doc "Whether all `attributes` are supported. `nil`, to remove a format, only is in a change."
  def valid?(attributes, removable?) when is_map(attributes) and attributes != %{} do
    Enum.all?(attributes, fn
      {format, nil} -> removable? and known?(format)
      {format, value} -> valid_format?(format, value)
    end) and Enum.count(@line_types, &(attributes[&1] != nil)) <= 1
  end

  def valid?(_attributes, _removable?), do: false

  def valid_embed?(%{"divider" => true} = embed), do: map_size(embed) == 1

  def valid_embed?(%{"image" => url} = embed) when map_size(embed) == 1 and is_binary(url),
    do: byte_size(url) <= @max_link_length and url =~ @image

  def valid_embed?(_embed), do: false

  defp known?(format) do
    format in @switches or
      format in ~w(header list indent align code-block link color background table alt width)
  end

  defp valid_format?(format, value) when format in @switches, do: value == true
  defp valid_format?("header", value), do: value in 1..6
  defp valid_format?("list", value), do: value in @lists
  defp valid_format?("indent", value), do: value in 1..8
  defp valid_format?("align", value), do: value in @alignments
  defp valid_format?("code-block", value), do: value == "plain"
  defp valid_format?("table", value) when is_binary(value), do: value =~ @row
  defp valid_format?("width", value) when is_binary(value), do: value =~ ~r/\A[1-9][0-9]{0,3}\z/

  defp valid_format?("alt", value) when is_binary(value),
    do: String.length(value) <= @max_alt_length

  defp valid_format?(format, value) when format in ~w(color background) and is_binary(value),
    do: value =~ @color

  defp valid_format?("link", value) when is_binary(value),
    do: byte_size(value) <= @max_link_length and value =~ @link

  defp valid_format?(_format, _value), do: false
end
