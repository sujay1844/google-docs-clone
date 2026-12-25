defmodule GoogleDocsClone.Design.Tree do
  @moduledoc """
  How the layers of a design are inside each other, with instances filled in from their
  parts. The browser does the same in tree.js.
  """

  @max_depth 60
  # What an instance doesn't get from its part
  @not_shared ~w(parent order name x y x2 y2 px py hidden locked part phone link)
  @max_preview_layers 300

  @doc "The layers on the canvas itself, each with those in it as `children`, in order."
  def nodes(design) do
    children = children(design)
    for id <- roots(design, children), do: build(id, design, children, nil, 0)
  end

  @doc "The frames on the canvas are the pages of a website, except for the parts."
  def pages(design),
    do:
      for(
        %{layer: %{"type" => "frame"} = layer} = node <- nodes(design),
        !layer["part"],
        !layer["of"],
        !layer["hidden"],
        do: node
      )

  def all_text(%{layer: %{"hidden" => true}}), do: []
  def all_text(%{layer: %{"type" => "text"} = layer}), do: [layer["text"] || ""]
  def all_text(%{children: children}), do: Enum.map(children, &all_text/1)

  @doc "The layers that it takes to show a page. When there are a lot, some are left out."
  def used_layers(page, design) do
    children = children(design)

    [page.id]
    |> Stream.unfold(fn
      [] -> nil
      [id | rest] -> {id, rest ++ [design[id]["of"] | children[id] || []]}
    end)
    |> Stream.filter(&is_map_key(design, &1))
    |> Stream.take(@max_preview_layers)
    |> Map.new(&{&1, design[&1]})
  end

  # The ids of the layers in each frame, in order.
  defp children(design) do
    design
    |> Enum.sort_by(fn {id, layer} -> {layer["order"], id} end)
    |> Enum.group_by(fn {_, layer} -> layer["parent"] end, fn {id, _} -> id end)
    |> Map.filter(fn {parent, _} -> parent == nil or frame?(design[parent]) end)
  end

  defp frame?(layer), do: layer["type"] == "frame"

  # Two people can put two frames in each other at the same time. One of them then goes
  # to the canvas, or both would be gone.
  defp roots(design, children) do
    roots = children[nil] || []
    reached = reach(roots, children, MapSet.new())

    {roots, _} =
      design
      |> Map.keys()
      |> Enum.sort()
      |> Enum.reduce({roots, reached}, fn id, {roots, reached} ->
        loop = if not MapSet.member?(reached, id), do: loop(id, design, [])

        if loop,
          do: {roots ++ [Enum.min(loop)], reach([Enum.min(loop)], children, reached)},
          else: {roots, reached}
      end)

    roots
  end

  defp reach(ids, children, reached) do
    Enum.reduce(ids, reached, fn id, reached ->
      if MapSet.member?(reached, id),
        do: reached,
        else: reach(children[id] || [], children, MapSet.put(reached, id))
    end)
  end

  # The layers that are in each other above this one, if there are any.
  defp loop(id, design, passed) do
    parent = design[id]["parent"]

    cond do
      id in passed -> [id | Enum.take_while(passed, &(&1 != id))]
      not frame?(design[parent] || %{}) -> nil
      true -> loop(parent, design, [id | passed])
    end
  end

  # `inside` is about the instance that this layer is shown in:
  # `{its id, path to this layer's part, what's different, parts that it's in}`
  defp build(id, design, children, inside, depth, loop_root \\ nil) do
    layer = design[id]
    path = path(inside, id)
    layer = own_values(layer, inside, path)
    node_id = if inside, do: elem(inside, 0) <> "/" <> path, else: id

    {layer, child_ids, inside} =
      if layer["type"] == "instance",
        do: fill_in(layer, node_id, path, design, children, inside),
        else: {layer, children[id] || [], inside}

    child_ids = if depth < @max_depth, do: child_ids -- [loop_root || id], else: []

    %{
      id: node_id,
      layer: layer,
      children:
        Enum.map(child_ids, &build(&1, design, children, inside, depth + 1, loop_root || id))
    }
  end

  defp path({_, "", _, _}, id), do: id
  defp path({_, path, _, _}, id), do: path <> "/" <> id
  defp path(nil, id), do: id

  defp own_values(layer, nil, _path), do: layer
  defp own_values(layer, {_, _, over, _}, path), do: Map.merge(layer, over[path] || %{})

  defp fill_in(layer, node_id, path, design, children, inside) do
    part = design[layer["of"]]
    {over, own} = Map.split_with(layer, fn {key, _} -> String.starts_with?(key, "over:") end)
    {outer, outer_over, parts} = if inside, do: inside |> Tuple.delete_at(1), else: {nil, %{}, []}

    if frame?(part || %{}) and part["part"] == true and layer["of"] not in parts do
      over =
        for {"over:" <> key, value} <- over, reduce: %{} do
          over ->
            [target, value_key] = String.split(key, ":")
            target = if outer, do: path <> "/" <> target, else: target
            Map.update(over, target, %{value_key => value}, &Map.put(&1, value_key, value))
        end

      over = Map.merge(over, outer_over, fn _, inner, outer -> Map.merge(inner, outer) end)
      look = part |> Map.drop(@not_shared) |> Map.merge(own) |> Map.put("type", "frame")
      inside = {outer || node_id, if(outer, do: path, else: ""), over, [layer["of"] | parts]}
      {look, children[layer["of"]] || [], inside}
    else
      {Map.merge(own, %{"type" => "frame", "layout" => "free"}), [], inside}
    end
  end
end
