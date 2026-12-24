defmodule GoogleDocsClone.DeltaTest do
  use ExUnit.Case, async: true
  use ExUnitProperties

  alias GoogleDocsClone.Delta

  test "gives the same results as the browser" do
    examples = "test/fixtures/quill_delta.json" |> File.read!() |> Jason.decode!()

    for %{"doc" => doc, "a" => a, "b" => b, "index" => index} = example <- examples do
      assert Delta.apply(doc, a) == {:ok, example["applied"]}
      assert Delta.compose(a, example["next"]) == example["composed"]
      assert Delta.transform(a, b, true) == example["first"]
      assert Delta.transform(a, b, false) == example["second"]
      # Quill also lists formats to remove that weren't there.
      assert Delta.apply(example["applied"], Delta.invert(a, doc)) ==
               Delta.apply(example["applied"], example["inverted"])

      assert Delta.transform_position(a, index, false) == example["position"]
      assert Delta.transform_position(a, index, true) == example["sticky_position"]
    end
  end

  property "everyone ends up with the same document" do
    check all(document <- document(), a <- change(document), b <- change(document)) do
      {:ok, after_a} = Delta.apply(document, a)
      {:ok, after_b} = Delta.apply(document, b)

      assert Delta.apply(after_a, Delta.transform(a, b, true)) ==
               Delta.apply(after_b, Delta.transform(b, a, false))
    end
  end

  property "composing is the same as applying one after the other" do
    check all(
            document <- document(),
            a <- change(document),
            {:ok, after_a} = Delta.apply(document, a),
            b <- change(after_a)
          ) do
      assert Delta.apply(document, Delta.compose(a, b)) == Delta.apply(after_a, b)
    end
  end

  property "composing many changes is the same as one by one" do
    check all(
            document <- document(),
            a <- change(document),
            {:ok, after_a} = Delta.apply(document, a),
            b <- change(after_a),
            {:ok, after_b} = Delta.apply(after_a, b),
            c <- change(after_b)
          ) do
      assert Delta.apply(document, Delta.compose_all([a, b, c])) == Delta.apply(after_b, c)
    end
  end

  property "inverting undoes a change" do
    check all(document <- document(), change <- change(document)) do
      {:ok, changed} = Delta.apply(document, change)
      assert Delta.apply(changed, Delta.invert(change, document)) == {:ok, document}
    end
  end

  property "replacing a document gives the other one" do
    check all(from <- document(), to <- document()) do
      assert Delta.apply(from, Delta.replace(from, to)) == {:ok, to}
    end
  end

  describe "apply/2" do
    test "refuses changes that don't fit the document" do
      document = %{"ops" => [%{"insert" => "ab\n"}]}

      for op <- [
            [%{"retain" => 4, "attributes" => %{"bold" => true}}],
            [%{"delete" => 4}],
            [%{"retain" => 2}, %{"delete" => 1}],
            [%{"insert" => "\n"}, %{"delete" => 3}],
            [%{"retain" => 3}, %{"insert" => "c\n"}],
            [%{"retain" => 3}, %{"insert" => "no newline"}]
          ] do
        assert Delta.apply(document, %{"ops" => op}) == :error
      end
    end

    test "raises when a change splits an emoji" do
      assert_raise ArgumentError, fn ->
        Delta.apply([%{"insert" => "😀\n"}], [%{"retain" => 1}, %{"insert" => "x"}])
      end
    end
  end

  describe "valid?/1" do
    test "accepts supported changes" do
      for op <- [
            %{"insert" => "a"},
            %{"insert" => %{"divider" => true}},
            %{"insert" => "a", "attributes" => %{"bold" => true, "color" => "#ff0000"}},
            %{"insert" => "\n", "attributes" => %{"list" => "checked", "indent" => 2}},
            %{"insert" => "a", "attributes" => %{"link" => "https://example.com/?a=b"}},
            %{"retain" => 1, "attributes" => %{"header" => nil}},
            %{"delete" => 2}
          ] do
        assert Delta.valid?(%{"ops" => [op]}), inspect(op)
      end
    end

    test "rejects anything else" do
      for op <- [
            %{"insert" => ""},
            %{"insert" => %{"video" => "https://example.com"}},
            %{"insert" => "a", "attributes" => %{}},
            %{"insert" => "a", "attributes" => %{"bold" => nil}},
            %{"insert" => "a", "attributes" => %{"onclick" => "alert(1)"}},
            %{"insert" => "a", "attributes" => %{"link" => "javascript:alert(1)"}},
            %{"insert" => "a", "attributes" => %{"link" => "https://a\njavascript:alert(1)"}},
            %{"insert" => "a", "attributes" => %{"color" => "red;background:url(//x)"}},
            %{"insert" => "a", "attributes" => %{"header" => 9}},
            %{"retain" => 1, "attributes" => %{"onclick" => nil}},
            %{"delete" => 1, "attributes" => %{"bold" => true}},
            %{"retain" => -1},
            %{"delete" => 0},
            %{},
            nil
          ] do
        refute Delta.valid?(%{"ops" => [op]}), inspect(op)
      end

      refute Delta.valid?(%{})
      refute Delta.valid?("nope")
    end
  end

  ## random documents and changes

  defp document do
    gen all(inserts <- list_of(insert(), max_length: 5), last <- attributes([true])) do
      newline = put_attributes(%{"insert" => "\n"}, last)
      Delta.compose(%{"ops" => []}, %{"ops" => inserts ++ [newline]})
    end
  end

  defp insert do
    gen all(
          content <-
            one_of([
              string(?a..?z, min_length: 1, max_length: 4),
              member_of(["\n", "é", "漢字", %{"divider" => true}])
            ]),
          attributes <- attributes([true])
        ) do
      put_attributes(%{"insert" => content}, attributes)
    end
  end

  # Leaves the last newline alone, as Quill does.
  defp change(document) do
    gen all(
          steps <- list_of({member_of([:retain, :delete]), integer(1..4)}, max_length: 5),
          inserts <- list_of(one_of([insert(), constant(nil)]), length: 5),
          formats <- list_of(attributes([true, nil]), length: 5)
        ) do
      {ops, _} =
        [steps, inserts, formats]
        |> Enum.zip()
        |> Enum.flat_map_reduce(Delta.length(document) - 1, fn {{kind, n}, insert, format},
                                                               left ->
          n = min(n, left)
          keep = %{Atom.to_string(kind) => n}
          keep = if kind == :retain, do: put_attributes(keep, format), else: keep
          {if(insert, do: [insert], else: []) ++ if(n > 0, do: [keep], else: []), left - n}
        end)

      Delta.wrap(ops)
    end
  end

  defp attributes(values) do
    gen all(
          inline <- list_of({member_of(~w(bold italic)), member_of(values)}, max_length: 2),
          line <- list_of({member_of(~w(header list)), member_of(values)}, max_length: 1)
        ) do
      Map.new(inline ++ line)
    end
  end

  defp put_attributes(op, attributes) when attributes == %{}, do: op
  defp put_attributes(op, attributes), do: Map.put(op, "attributes", attributes)
end
