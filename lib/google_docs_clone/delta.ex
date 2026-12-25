defmodule GoogleDocsClone.Delta do
  @moduledoc """
  Operational Transformation over rich text, compatible with Quill's `quill-delta`.

  A delta is `%{"ops" => [op, ...]}` (or just the ops list). Each op is one of:

    - `%{"insert" => text}` or `%{"insert" => %{"divider" => true}}` — insert text or an embed
    - `%{"retain" => n}` — keep N characters
    - `%{"delete" => n}` — drop N characters

  Inserts and retains can have `"attributes"`, the formatting to give the text. In a
  retain, `nil` removes a format. An embed counts as one character. A document is a
  delta with only inserts, and ends with a newline.

  Lengths are measured in UTF-16 code units, like JavaScript strings, so they agree
  with Quill's.
  """

  alias GoogleDocsClone.Formats

  @type op :: %{optional(String.t()) => term()}
  @type delta :: %{required(String.t()) => [op()]} | [op()]

  @spec ops(delta()) :: [op()]
  def ops(%{"ops" => ops}) when is_list(ops), do: ops
  def ops(ops) when is_list(ops), do: ops

  @spec wrap([op()]) :: %{required(String.t()) => [op()]}
  def wrap(ops), do: %{"ops" => ops}

  @doc "A change that does nothing."
  def nothing, do: wrap([])

  @doc "Whether `delta` contains only the operations and formats supported by this app."
  @spec valid?(term()) :: boolean()
  def valid?(%{"ops" => ops}) when is_list(ops), do: Enum.all?(ops, &valid_op?/1)
  def valid?(_), do: false

  defp valid_op?(%{"attributes" => attributes} = op) do
    op = Map.delete(op, "attributes")

    not is_map_key(op, "delete") and valid_op?(op) and
      Formats.valid?(attributes, is_map_key(op, "retain"))
  end

  defp valid_op?(%{"insert" => text} = op) when map_size(op) == 1 and is_binary(text),
    do: text != ""

  defp valid_op?(%{"insert" => embed} = op) when map_size(op) == 1,
    do: Formats.valid_embed?(embed)

  defp valid_op?(%{"retain" => n} = op) when map_size(op) == 1, do: is_integer(n) and n > 0
  defp valid_op?(%{"delete" => n} = op) when map_size(op) == 1, do: is_integer(n) and n > 0
  defp valid_op?(_), do: false

  @spec op_length(op()) :: non_neg_integer()
  def op_length(%{"insert" => text}) when is_binary(text), do: count_units(text, 0)
  def op_length(%{"insert" => _embed}), do: 1
  def op_length(%{"retain" => n}) when is_integer(n), do: n
  def op_length(%{"delete" => n}) when is_integer(n), do: n

  @spec length(delta()) :: non_neg_integer()
  def length(delta), do: delta |> ops() |> Enum.sum_by(&op_length/1)

  @doc "The text of a document, without its formatting and embeds."
  @spec text(delta()) :: String.t()
  def text(document) do
    for %{"insert" => text} when is_binary(text) <- ops(document), into: "", do: text
  end

  @doc "The text of a piece of a document."
  @spec text(delta(), non_neg_integer(), pos_integer()) :: String.t()
  def text(document, position, length) do
    rest = __MODULE__.length(document) - position - length

    [%{"delete" => position}, %{"retain" => length}, %{"delete" => rest}]
    |> Enum.filter(&(op_length(&1) > 0))
    |> then(&compose(document, &1))
    |> text()
  end

  @doc """
  Apply a change to a document. Fails when the change doesn't fit the document, or when
  it replaces the last line break. Two of those changes together could leave none.
  """
  @spec apply(delta(), delta()) :: {:ok, delta()} | :error
  def apply(document, change) do
    if keeps_end?(ops(change), __MODULE__.length(document)),
      do: {:ok, compose(document, change)},
      else: :error
  end

  defp keeps_end?([], _left), do: true
  defp keeps_end?([%{"insert" => _} | rest], left), do: left > 0 and keeps_end?(rest, left)
  defp keeps_end?([%{"delete" => n} | rest], left), do: left > n and keeps_end?(rest, left - n)
  defp keeps_end?([%{"retain" => n} | rest], left), do: left >= n and keeps_end?(rest, left - n)

  @doc "The change that turns one document into another, by replacing all of its text."
  @spec replace(delta(), delta()) :: delta()
  def replace(from, to) do
    [old_end, new_end] = Enum.map([from, to], &(&1 |> ops() |> List.last() |> attributes()))
    removed = Map.new(old_end, fn {key, _} -> {key, nil} end)
    last = put_attributes(%{"retain" => 1}, Map.merge(removed, new_end))

    to
    |> compose([%{"retain" => __MODULE__.length(to) - 1}, %{"delete" => 1}])
    |> ops()
    |> Kernel.++([%{"delete" => __MODULE__.length(from) - 1}, last])
    |> Enum.reject(&(op_length(&1) == 0))
    |> wrap()
  end

  @doc "Compose two deltas: a followed by b."
  @spec compose(delta(), delta()) :: %{required(String.t()) => [op()]}
  def compose(a, b), do: ops(a) |> do_compose(ops(b), []) |> finish()

  @doc "Compose changes that were made one after the other."
  @spec compose_all([delta()]) :: delta()
  def compose_all([]), do: wrap([])
  def compose_all([delta]), do: delta

  # Halves keep the deltas small for as long as possible.
  def compose_all(deltas) do
    {first, second} = deltas |> Enum.split(deltas |> Kernel.length() |> div(2))
    compose(compose_all(first), compose_all(second))
  end

  defp do_compose(a_ops, [%{"insert" => _} = b | rest_b], acc),
    do: do_compose(a_ops, rest_b, push(acc, b))

  defp do_compose([%{"delete" => _} = a | rest_a], b_ops, acc),
    do: do_compose(rest_a, b_ops, push(acc, a))

  # The end of a delta is an endless retain.
  defp do_compose([], rest_b, acc), do: push_all(acc, rest_b)
  defp do_compose(rest_a, [], acc), do: push_all(acc, rest_a)

  defp do_compose(a_ops, b_ops, acc) do
    {a, b, rest_a, rest_b} = next_pair(a_ops, b_ops)

    acc =
      case {a, b} do
        {%{"insert" => _}, %{"delete" => _}} -> acc
        {_, %{"delete" => _}} -> push(acc, b)
        _ -> push(acc, put_attributes(a, compose_attributes(a, b)))
      end

    do_compose(rest_a, rest_b, acc)
  end

  @doc """
  Transform delta `b` against delta `a`. If `priority` is true, `a` is treated as
  having happened first: its inserts come before those of `b` at the same position,
  and its formatting wins.

  Satisfies TP1: for any document `d`,

      compose(compose(d, a), transform(a, b, true)) == compose(compose(d, b), transform(b, a, false))
  """
  @spec transform(delta(), delta(), boolean()) :: %{required(String.t()) => [op()]}
  def transform(a, b, priority) when is_boolean(priority),
    do: ops(a) |> do_transform(ops(b), priority, []) |> finish()

  defp do_transform([%{"insert" => _} | _] = a_ops, [%{"insert" => _} = b | rest_b], false, acc),
    do: do_transform(a_ops, rest_b, false, push(acc, b))

  defp do_transform([%{"insert" => _} = a | rest_a], b_ops, priority, acc),
    do: do_transform(rest_a, b_ops, priority, push(acc, %{"retain" => op_length(a)}))

  defp do_transform(a_ops, [%{"insert" => _} = b | rest_b], priority, acc),
    do: do_transform(a_ops, rest_b, priority, push(acc, b))

  defp do_transform([], rest_b, _priority, acc), do: push_all(acc, rest_b)
  defp do_transform(_rest_a, [], _priority, acc), do: acc

  defp do_transform(a_ops, b_ops, priority, acc) do
    {a, b, rest_a, rest_b} = next_pair(a_ops, b_ops)

    acc =
      case {a, b} do
        {%{"delete" => _}, _} -> acc
        {_, %{"delete" => _}} -> push(acc, b)
        _ -> push(acc, put_attributes(b, transform_attributes(a, b, priority)))
      end

    do_transform(rest_a, rest_b, priority, acc)
  end

  @doc "Where `index` ends up after `delta`. `sticky?` keeps it before text inserted right there."
  @spec transform_position(delta(), non_neg_integer(), boolean()) :: non_neg_integer()
  def transform_position(delta, index, sticky?),
    do: delta |> ops() |> do_transform_position(0, index, sticky?)

  defp do_transform_position([op | rest], offset, index, sticky?) when offset <= index do
    length = op_length(op)

    case op do
      %{"delete" => _} ->
        do_transform_position(rest, offset, index - min(length, index - offset), sticky?)

      %{"insert" => _} when offset < index or not sticky? ->
        do_transform_position(rest, offset + length, index + length, sticky?)

      _ ->
        do_transform_position(rest, offset + length, index, sticky?)
    end
  end

  defp do_transform_position(_ops, _offset, index, _sticky?), do: index

  @doc "The change that undoes `delta`, which was made to `document`."
  @spec invert(delta(), delta()) :: %{required(String.t()) => [op()]}
  def invert(delta, document), do: ops(delta) |> do_invert(ops(document), []) |> finish()

  defp do_invert([], _document, acc), do: acc

  defp do_invert([%{"insert" => _} = op | rest], document, acc),
    do: do_invert(rest, document, push(acc, %{"delete" => op_length(op)}))

  defp do_invert(delta, document, acc) do
    {op, original, rest, rest_document} = next_pair(delta, document)

    acc =
      case op do
        %{"delete" => _} -> push(acc, original)
        %{"retain" => _} -> push(acc, put_attributes(op, invert_attributes(op, original)))
      end

    do_invert(rest, rest_document, acc)
  end

  ## attributes

  defp attributes(op), do: Map.get(op, "attributes", %{})

  defp put_attributes(op, attributes) when attributes == %{}, do: Map.delete(op, "attributes")
  defp put_attributes(op, attributes), do: Map.put(op, "attributes", attributes)

  defp compose_attributes(a, b) do
    {type_a, others_a} = a |> attributes() |> Formats.split_line_type()
    {type_b, others_b} = b |> attributes() |> Formats.split_line_type()

    others_a
    |> Map.merge(others_b)
    |> put_line_type(if type_b == :unchanged, do: type_a, else: type_b)
    |> then(&if is_map_key(a, "insert"), do: drop_removals(&1), else: &1)
  end

  defp transform_attributes(a, b, priority) do
    {type_a, others_a} = a |> attributes() |> Formats.split_line_type()
    {type_b, others_b} = b |> attributes() |> Formats.split_line_type()

    if priority,
      do:
        others_b
        |> Map.drop(Map.keys(others_a))
        |> put_line_type(if type_a == :unchanged, do: type_b, else: :unchanged),
      else: put_line_type(others_b, type_b)
  end

  defp invert_attributes(op, original) do
    {type, others} = op |> attributes() |> Formats.split_line_type()
    {type_before, others_before} = original |> attributes() |> Formats.split_line_type()

    for(
      {key, value} <- others,
      others_before[key] != value,
      into: %{},
      do: {key, others_before[key]}
    )
    |> put_line_type(
      case {type, type_before} do
        {:unchanged, _} -> :unchanged
        {_, :unchanged} -> :none
        _ -> type_before
      end
    )
  end

  defp put_line_type(attributes, :unchanged), do: attributes
  defp put_line_type(attributes, :none), do: Map.merge(attributes, Formats.no_line_type())
  defp put_line_type(attributes, type), do: Map.merge(attributes, type)

  # A removed format only has to be remembered while it's still a change.
  defp drop_removals(attributes), do: Map.reject(attributes, fn {_, value} -> value == nil end)

  ## building and splitting

  # Adds an op to a reversed list, merging it with the previous one where possible.
  defp push([%{"delete" => m} | acc], %{"delete" => n}), do: [%{"delete" => m + n} | acc]

  # Inserting before or after deleting is the same change, so always insert first.
  defp push([%{"delete" => _} = delete | acc], %{"insert" => _} = op),
    do: [delete | push(acc, op)]

  defp push([last | rest] = acc, op) do
    case {last, op} do
      {%{"retain" => m}, %{"retain" => n}} ->
        if attributes(last) == attributes(op),
          do: [%{last | "retain" => m + n} | rest],
          else: [op | acc]

      {%{"insert" => s}, %{"insert" => t}} when is_binary(s) and is_binary(t) ->
        if attributes(last) == attributes(op),
          do: [%{last | "insert" => s <> t} | rest],
          else: [op | acc]

      _ ->
        [op | acc]
    end
  end

  defp push([], op), do: [op]

  defp push_all(acc, ops) do
    Enum.reduce(ops, acc, fn
      %{"retain" => _} = op, acc ->
        push(acc, put_attributes(op, transform_attributes(%{}, op, false)))

      op, acc ->
        push(acc, op)
    end)
  end

  # A plain retain at the end does nothing.
  defp finish([%{"retain" => _} = op | acc]) when map_size(op) == 1, do: finish(acc)
  defp finish(acc), do: acc |> Enum.reverse() |> wrap()

  # The first op of both lists, cut to the same length, and what is left of the lists.
  defp next_pair([a | rest_a], [b | rest_b]) do
    length_a = op_length(a)
    length_b = op_length(b)

    cond do
      length_a == length_b ->
        {a, b, rest_a, rest_b}

      length_a < length_b ->
        {b, tail} = split_op(b, length_a)
        {a, b, rest_a, [tail | rest_b]}

      true ->
        {a, tail} = split_op(a, length_b)
        {a, b, [tail | rest_a], rest_b}
    end
  end

  defp split_op(%{"insert" => text} = op, n) do
    {head, tail} = split_text(text, n)
    {%{op | "insert" => head}, %{op | "insert" => tail}}
  end

  defp split_op(%{"retain" => total} = op, n),
    do: {%{op | "retain" => n}, %{op | "retain" => total - n}}

  defp split_op(%{"delete" => total}, n), do: {%{"delete" => n}, %{"delete" => total - n}}

  defp split_text(text, n) do
    bytes = bytes_for_units(text, n, 0)
    <<head::binary-size(^bytes), tail::binary>> = text
    {head, tail}
  end

  defp bytes_for_units(_text, 0, bytes), do: bytes

  defp bytes_for_units(<<char::utf8, rest::binary>>, n, bytes) when char < 0x80,
    do: bytes_for_units(rest, n - 1, bytes + 1)

  defp bytes_for_units(<<char::utf8, rest::binary>>, n, bytes) when char < 0x800,
    do: bytes_for_units(rest, n - 1, bytes + 2)

  defp bytes_for_units(<<char::utf8, rest::binary>>, n, bytes) when char < 0x10000,
    do: bytes_for_units(rest, n - 1, bytes + 3)

  # Characters like emoji are two code units.
  defp bytes_for_units(<<_char::utf8, rest::binary>>, n, bytes) when n >= 2,
    do: bytes_for_units(rest, n - 2, bytes + 4)

  defp bytes_for_units(_text, _n, _bytes),
    do: raise(ArgumentError, "delta splits a surrogate pair")

  defp count_units(<<char::utf8, rest::binary>>, n) when char < 0x10000,
    do: count_units(rest, n + 1)

  defp count_units(<<_char::utf8, rest::binary>>, n), do: count_units(rest, n + 2)
  defp count_units(<<>>, n), do: n
end
