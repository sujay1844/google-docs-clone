defmodule GoogleDocsClone.Design.Starters do
  @moduledoc """
  Designs to start with. They're made of the same sections that the editor has in its
  Insert menu, which are layers with those in them as `children`.
  """

  @path Path.join(__DIR__, "sections.json")
  @external_resource @path
  @sections @path |> File.read!() |> Jason.decode!() |> Map.fetch!("sections") |> Map.new(&{&1["id"], &1["layer"]})

  @page %{
    "type" => "frame",
    "name" => "Home",
    "x" => 0,
    "y" => 0,
    "w" => 1280,
    "fill" => "#ffffff",
    "clip" => true
  }

  @starters [
    {"website", "Website", ~w(header hero features review action footer)},
    {"product", "Product page", ~w(header hero picture prices footer)}
  ]

  @doc "As `{name, title}`"
  def all, do: for({name, title, _} <- @starters, do: {name, title})

  @doc "The title and the layers of a design to start with. Without a name, that's an empty page."
  def get(name) do
    case List.keyfind(@starters, name, 0) do
      {_, title, sections} -> %{title: title, design: build(sections)}
      nil -> %{title: "", design: blank()}
    end
  end

  def blank, do: %{"page" => Map.merge(@page, %{"order" => "V", "h" => 800, "stack" => "tablet"})}

  defp build(sections) do
    children = Enum.map(sections, &Map.fetch!(@sections, &1))
    page = Map.merge(@page, %{"layout" => "column", "sh" => "hug", "children" => children})
    page |> layers(nil, "V", "page") |> Map.new()
  end

  # Every layer gets an id from its place, so there's no need for random ones.
  defp layers(layer, parent, order, id) do
    {children, values} = Map.pop(layer, "children", [])
    values = Map.put(values, "order", order)
    values = if parent, do: Map.put(values, "parent", parent), else: values

    below =
      children
      |> Enum.with_index()
      |> Enum.flat_map(fn {child, index} ->
        layers(child, id, <<?B + index>>, id <> "-" <> Integer.to_string(index))
      end)

    [{id, values} | below]
  end
end
