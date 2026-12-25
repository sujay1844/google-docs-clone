defmodule GoogleDocsClone.Design do
  @moduledoc """
  Designs are pages that people draw together. A design is a map of layers by id. What
  layers can have is in `GoogleDocsClone.Design.Layer`.

  A change is a map by id too, of what happens to each layer. That's one of:

    - `%{"new" => layer}` to add it, or replace it as a whole
    - `%{"del" => true}` to remove it
    - `%{"set" => values, "text" => ops}`, where `nil` removes a value, and `ops` are those
      of a delta for the layer's text, so that people can type together

  This does for designs what `GoogleDocsClone.Delta` does for text. Design changes in the
  browser are in change.js, which has to give exactly the same results.
  """

  alias GoogleDocsClone.Delta
  alias GoogleDocsClone.Design.{Layer, Tree}

  @max_layers 5000

  @type design :: %{String.t() => map()}
  @type change :: %{String.t() => map()}

  @doc "A change that does nothing."
  def nothing, do: %{}

  def valid?(change) when is_map(change),
    do: Enum.all?(change, fn {id, entry} -> Layer.valid_id?(id) and valid_entry?(entry) end)

  def valid?(_), do: false

  defp valid_entry?(%{"del" => true} = entry), do: map_size(entry) == 1
  defp valid_entry?(%{"new" => layer} = entry), do: map_size(entry) == 1 and Layer.valid?(layer)

  defp valid_entry?(entry) when is_map(entry) and map_size(entry) > 0 do
    Enum.all?(entry, fn
      {"set", values} -> is_map(values) and Layer.valid_values?(values)
      {"text", ops} -> valid_text?(ops)
      _ -> false
    end)
  end

  defp valid_entry?(_), do: false

  # Plain text, without formats and pictures.
  defp valid_text?(ops) do
    Delta.valid?(%{"ops" => ops}) and
      Enum.all?(ops, &(map_size(&1) == 1 and not is_map(&1["insert"])))
  end

  @doc "Makes a change to a design. Fails when it doesn't fit, or when there are too many layers."
  @spec apply(design(), change()) :: {:ok, design()} | :error
  def apply(design, change) do
    fits? = Enum.all?(change, fn {id, entry} -> fits?(design[id], entry) end)
    changed = if fits?, do: put(design, change)

    cond do
      not fits? -> :error
      map_size(changed) > @max_layers and map_size(changed) > map_size(design) -> :error
      true -> {:ok, changed}
    end
  end

  defp fits?(%{} = layer, %{"text" => ops}) do
    needed = for op <- ops, not is_map_key(op, "insert"), do: Delta.op_length(op)
    Enum.sum(needed) <= Delta.length(document(layer["text"]))
  end

  defp fits?(_layer, _entry), do: true

  defp put(design, change) do
    Enum.reduce(change, design, fn {id, entry}, design ->
      case apply_entry(design[id], entry) do
        nil -> Map.delete(design, id)
        layer -> Map.put(design, id, layer)
      end
    end)
  end

  defp apply_entry(_layer, %{"del" => _}), do: nil
  defp apply_entry(_layer, %{"new" => layer}), do: layer
  defp apply_entry(nil, _entry), do: nil

  defp apply_entry(layer, entry) do
    changed = put_values(layer, entry["set"] || %{})

    if ops = entry["text"],
      do: Map.put(changed, "text", changed["text"] |> document() |> Delta.compose(ops) |> Delta.text()),
      else: changed
  end

  defp put_values(layer, values),
    do: layer |> Map.merge(values) |> Map.reject(fn {_, value} -> value == nil end)

  defp document(text) when text in [nil, ""], do: []
  defp document(text), do: [%{"insert" => text}]

  @doc "Compose changes that were made one after the other."
  def compose_all([]), do: nothing()
  def compose_all(changes), do: Enum.reduce(changes, &compose(&2, &1))

  @doc "One change with the result of `first` followed by `second`."
  def compose(first, second) do
    first
    |> Map.merge(second, fn _id, one, other -> compose_entries(one, other) end)
    |> without_empty()
  end

  defp compose_entries(_, %{"new" => _} = second), do: second
  defp compose_entries(_, %{"del" => _} = second), do: second
  defp compose_entries(%{"del" => _} = first, _), do: first

  defp compose_entries(%{"new" => layer}, second), do: %{"new" => apply_entry(layer, second)}

  defp compose_entries(first, second) do
    entry(
      Map.merge(first["set"] || %{}, second["set"] || %{}),
      Delta.compose(first["text"] || [], second["text"] || [])
    )
  end

  @doc """
  `change` as it is after `done`, when both were made to the same design. `came_first?` is
  about `done`. Where both set the same value, the one that came last wins.
  """
  def transform(done, change, came_first?) do
    change
    |> Map.new(fn {id, entry} -> {id, transform_entry(done[id], entry, came_first?)} end)
    |> without_empty()
  end

  defp transform_entry(nil, entry, _), do: entry
  defp transform_entry(%{"del" => _}, %{"new" => _} = entry, true), do: entry
  defp transform_entry(%{"del" => _}, _entry, _), do: nil
  defp transform_entry(%{"new" => _}, _entry, false), do: nil
  defp transform_entry(%{"new" => _}, %{"set" => values}, true), do: entry(values, [])
  defp transform_entry(%{"new" => _}, %{"text" => _}, true), do: nil
  defp transform_entry(%{"new" => _}, entry, true), do: entry
  defp transform_entry(_done, %{"del" => _} = entry, _), do: entry
  defp transform_entry(_done, %{"new" => _} = entry, true), do: entry

  defp transform_entry(done, %{"new" => layer}, false),
    do: %{"new" => put_values(layer, done["set"] || %{})}

  defp transform_entry(done, change, came_first?) do
    values = change["set"] || %{}
    kept = if came_first?, do: values, else: Map.drop(values, Map.keys(done["set"] || %{}))
    entry(kept, Delta.transform(done["text"] || [], change["text"] || [], came_first?))
  end

  @doc "What undoes a change that was made to `design`."
  def invert(change, design) do
    change
    |> Map.new(fn {id, entry} -> {id, invert_entry(design[id], entry)} end)
    |> without_empty()
  end

  defp invert_entry(nil, %{"new" => _}), do: %{"del" => true}
  defp invert_entry(nil, _entry), do: nil
  defp invert_entry(layer, %{"new" => _}), do: %{"new" => layer}
  defp invert_entry(layer, %{"del" => _}), do: %{"new" => layer}

  defp invert_entry(layer, entry) do
    values = Map.new(entry["set"] || %{}, fn {key, _} -> {key, layer[key]} end)
    entry(values, Delta.invert(entry["text"] || [], document(layer["text"])))
  end

  defp entry(values, text) do
    ops = Delta.ops(text)
    entry = if values == %{}, do: %{}, else: %{"set" => values}
    entry = if ops == [], do: entry, else: Map.put(entry, "text", ops)
    if entry != %{}, do: entry
  end

  defp without_empty(change), do: Map.reject(change, fn {_, entry} -> entry == nil end)

  @doc "All text in a design, for the search on the home page."
  def text(design) do
    design |> Tree.nodes() |> Enum.map(&Tree.all_text/1) |> List.flatten() |> Enum.join("\n")
  end

  @doc "The layers of the first page, for its picture on the home page."
  def preview(design) do
    case Tree.pages(design) do
      [page | _] -> page |> Tree.used_layers(design) |> put_in([page.id, "order"], "0")
      [] -> %{}
    end
  end

  @doc "The page that a new design starts with."
  def blank do
    %{
      "page" => %{
        "type" => "frame",
        "name" => "Home",
        "order" => "V",
        "x" => 0,
        "y" => 0,
        "w" => 1280,
        "h" => 800,
        "fill" => "#ffffff",
        "clip" => true,
        "stack" => "tablet"
      }
    }
  end
end
