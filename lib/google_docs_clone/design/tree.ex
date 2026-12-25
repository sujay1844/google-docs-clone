defmodule GoogleDocsClone.Design.Tree do
  @moduledoc """
  How the layers of a design are inside each other, with instances filled in from their
  parts. The browser does the same in tree.js.
  """

  alias GoogleDocsClone.Delta
  alias GoogleDocsClone.Design.Layer

  @max_depth 60
  # Parts with copies of other parts in them multiply. This is what all copies together can
  # have. A layer counts as one, and more when it has a long text.
  @max_copied 10_000
  # What an instance doesn't get from its part
  @not_shared ~w(parent order name x y x2 y2 px py hidden locked part phone link)
  @max_preview_layers 300

  @doc "The layers on the canvas itself, each with those in it as `children`, in order."
  def nodes(design) do
    children = children(design)

    {nodes, _copied} =
      design
      |> roots(children)
      |> Enum.map_reduce(0, &build(&1, design, children, nil, 0, &1, &2))

    nodes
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

    take([page.id], design, children, %{})
  end

  defp take([], _design, _children, taken), do: taken

  defp take(_ids, _design, _children, taken) when map_size(taken) >= @max_preview_layers,
    do: taken

  defp take([id | rest], design, children, taken)
       when is_map_key(taken, id) or not is_map_key(design, id),
       do: take(rest, design, children, taken)

  defp take([id | rest], design, children, taken) do
    next = List.wrap(design[id]["of"]) ++ (children[id] || [])
    take(rest ++ next, design, children, Map.put(taken, id, design[id]))
  end

  # The ids of the layers in each frame, in order. Someone can put a layer in a frame while
  # someone else deletes that. Then it's on the canvas, or it would be gone.
  defp children(design) do
    design
    |> Enum.sort_by(fn {id, layer} -> {layer["order"], id} end)
    |> Enum.group_by(
      fn {_, %{} = layer} -> if frame?(design[layer["parent"]] || %{}), do: layer["parent"] end,
      fn {id, _} -> id end
    )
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
        if MapSet.member?(reached, id) do
          {roots, reached}
        else
          root = id |> loop(design, []) |> Enum.min()
          {roots ++ [root], reach([root], children, reached)}
        end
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

  # The layers that are in each other above this one. It has some, or it would be on the canvas
  # or in something that is.
  defp loop(id, design, passed, seen \\ MapSet.new()) do
    if MapSet.member?(seen, id),
      do: [id | Enum.take_while(passed, &(&1 != id))],
      else: loop(design[id]["parent"], design, [id | passed], MapSet.put(seen, id))
  end

  # `inside` is about the instance that this layer is shown in:
  # `{its id, path to this layer's part, what's different, parts that it's in}`
  defp build(id, design, children, inside, depth, root, copied) do
    layer = design[id]
    path = path(inside, id)
    layer = own_values(layer, inside, path)
    node_id = if inside, do: elem(inside, 0) <> "/" <> path, else: id
    copied = if inside, do: copied + cost(layer), else: copied

    {layer, child_ids, inside} =
      if layer["type"] == "instance",
        do: fill_in(layer, node_id, path, design, children, inside),
        else: {layer, children[id] || [], inside}

    child_ids = if depth < @max_depth, do: child_ids -- [root], else: []

    {nodes, copied} =
      Enum.flat_map_reduce(child_ids, copied, fn
        _child, copied when inside != nil and copied >= @max_copied ->
          {[], copied}

        child, copied ->
          {node, copied} = build(child, design, children, inside, depth + 1, root, copied)
          {[node], copied}
      end)

    {%{id: node_id, layer: without_none(layer), children: nodes}, copied}
  end

  defp cost(%{"type" => "text", "text" => text}),
    do: 1 + div(Delta.op_length(%{"insert" => text}), 1000)

  defp cost(_layer), do: 1

  # A copy can go without something that its part has.
  defp without_none(layer),
    do: Map.reject(layer, fn {key, value} -> value == "none" and Layer.optional?(key) end)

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
