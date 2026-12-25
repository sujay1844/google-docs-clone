defmodule GoogleDocsClone.DesignTest do
  use ExUnit.Case, async: true

  alias GoogleDocsClone.Design
  alias GoogleDocsClone.Design.{Style, Tree}

  @frame %{"type" => "frame", "order" => "V"}
  @text %{"type" => "text", "order" => "V", "text" => "Hello"}

  test "gives the same results as the browser" do
    for example <- examples("design_changes") do
      %{"design" => design, "a" => a, "b" => b, "next" => next} = example

      assert Design.valid?(a)
      assert Design.apply(design, a) == {:ok, example["applied"]}
      assert Design.transform(a, b, true) == example["first"]
      assert Design.transform(a, b, false) == example["second"]
      assert Design.invert(a, design) == example["inverted"]
      assert Design.apply(example["applied"], example["inverted"]) == {:ok, design}

      # The browser can write the same text change in two pieces.
      both = Design.apply(example["applied"], next)
      assert Design.apply(design, Design.compose_all([a, next])) == both
      assert Design.apply(design, example["composed"]) == both
    end
  end

  test "layers look the same on published pages as in the editor" do
    for %{"design" => design, "nodes" => nodes} <- examples("design_looks") do
      assert Enum.map(Tree.nodes(design), &describe(&1, nil, 0)) == nodes
    end
  end

  defp describe(%{id: id, layer: layer, children: children}, place, order) do
    children =
      Enum.zip_with(
        children,
        Style.reading_order(layer, children),
        &describe(&1, Style.layout(layer), &2)
      )

    %{
      "id" => id,
      "layer" => layer,
      "style" => Style.style(layer, place, order),
      "classes" => Style.classes(layer, place),
      "children" => children
    }
  end

  defp examples(name), do: "test/fixtures/#{name}.json" |> File.read!() |> Jason.decode!()

  test "only takes values that are safe to show on a published page" do
    for values <- [
          %{"x" => -10.5, "fill" => "#ff000080", "link" => "https://example.com/a?b=c"},
          %{"link" => "page:abc", "fill" => nil},
          %{"link" => "mailto:sam@example.com"},
          %{"link" => "tel:+31201234567"},
          %{"image" => "/images/abc_-123", "font" => "lora"},
          %{"over:abc/def:text" => "Hi", "over:abc:hidden" => true}
        ] do
      assert Design.valid?(%{"a" => %{"set" => values}}), inspect(values)
    end

    for values <- [
          %{"fill" => "red;position:fixed"},
          %{"fill" => "#FF0000"},
          %{"fill" => "#ff0000\n"},
          %{"link" => "javascript:alert(1)"},
          %{"link" => "data:text/html,hi"},
          %{"link" => " https://example.com"},
          %{"link" => "https://example.com/a b"},
          %{"image" => "https://example.com/track.png"},
          %{"image" => "/images/../export"},
          %{"font" => "Comic Sans"},
          %{"w" => -1},
          %{"w" => "10"},
          %{"x" => 1.0e300},
          %{"columns" => 2.5},
          %{"opacity" => 2},
          %{"order" => nil},
          %{"type" => "frame"},
          %{"text" => "Not like this"},
          %{"onclick" => "alert(1)"},
          %{"over:abc:of" => "def"},
          %{"over:abc:fill" => "red"},
          %{"over:a b:text" => "Hi"},
          %{"name" => "a\0b"}
        ] do
      refute Design.valid?(%{"a" => %{"set" => values}}), inspect(values)
    end
  end

  test "only takes changes that make sense" do
    for change <- [
          nil,
          [],
          %{"a" => nil},
          %{"a" => %{}},
          %{"a b" => %{"del" => true}},
          %{"a" => %{"del" => true, "set" => %{"x" => 1}}},
          %{"a" => %{"new" => %{"type" => "script", "order" => "V"}}},
          %{"a" => %{"new" => %{"type" => "text"}}},
          %{"a" => %{"new" => %{"type" => "text", "order" => "V", "text" => 5}}},
          %{"a" => %{"text" => [%{"insert" => "x", "attributes" => %{"bold" => true}}]}},
          %{"a" => %{"text" => [%{"insert" => %{"divider" => true}}]}},
          %{"a" => %{"text" => [%{"retain" => -1}]}}
        ] do
      refute Design.valid?(change), inspect(change)
    end

    assert Design.apply(%{"a" => @text}, %{"a" => %{"text" => [%{"delete" => 6}]}}) == :error
    # Someone else may have deleted the layer.
    assert Design.apply(%{}, %{"a" => %{"text" => [%{"delete" => 6}]}}) == {:ok, %{}}
  end

  test "a design can't get more layers than anyone needs" do
    design = Map.new(1..5000, &{"l#{&1}", @frame})
    assert Design.apply(design, %{"more" => %{"new" => @frame}}) == :error

    assert {:ok, _} =
             Design.apply(design, %{"l1" => %{"del" => true}, "more" => %{"new" => @frame}})
  end

  test "frames that people put in each other at the same time stay visible" do
    design = %{
      "a" => Map.put(@frame, "parent", "b"),
      "b" => Map.put(@frame, "parent", "a"),
      "c" => Map.put(@text, "parent", "b")
    }

    assert [%{id: "a", children: [%{id: "b", children: [%{id: "c"}]}]}] = Tree.nodes(design)
  end

  test "copies of parts in parts, and long chains of frames, can't keep the server busy" do
    parts =
      for i <- 0..40, id <- ["p", "l", "r"], into: %{"page" => @frame} do
        if id == "p",
          do: {"p#{i}", Map.put(@frame, "part", true)},
          else:
            {"#{id}#{i}",
             %{"type" => "instance", "order" => "V", "parent" => "p#{i}", "of" => "p#{i + 1}"}}
      end

    long = Map.merge(@text, %{"parent" => "p40", "text" => String.duplicate("a", 100_000)})
    chain = Map.new(1..5000, &{"f#{&1}", Map.put(@frame, "parent", "f#{&1 + 1}")})
    loops = Map.put(chain, "f5000", Map.put(@frame, "parent", "f1"))

    for design <- [parts, Map.put(parts, "long", long), chain, loops] do
      {time, nodes} = :timer.tc(fn -> Tree.nodes(design) end)
      assert time < 2_000_000
      assert count(nodes) <= 15_000
      assert nodes |> Enum.map(&Tree.all_text/1) |> IO.iodata_length() < 15_000_000
    end
  end

  defp count(nodes), do: Enum.sum_by(nodes, &(1 + count(&1.children)))

  test "a layer whose frame was deleted by someone else goes to the canvas" do
    design = %{"a" => Map.put(@text, "parent", "gone"), "b" => Map.put(@frame, "parent", "a")}
    assert [%{id: "a"}, %{id: "b"}] = Tree.nodes(design)
  end

  test "the picture of a page has everything on it, and nothing of other pages" do
    texts = Map.new(1..200, &{"t#{&1}", Map.put(@text, "parent", "page")})
    others = Map.new(1..50, &{"other#{&1}", Map.put(@frame, "order", "Z")})
    design = texts |> Map.merge(others) |> Map.put("page", Map.put(@frame, "order", "A"))

    assert design |> Design.preview() |> Map.keys() |> Enum.sort() ==
             Enum.sort(["page" | Map.keys(texts)])
  end

  test "a part doesn't show itself" do
    part = Map.put(@frame, "part", true)

    design = %{
      "a" => part,
      "b" => part,
      "in_a" => %{"type" => "instance", "order" => "V", "of" => "b", "parent" => "a"},
      "in_b" => %{"type" => "instance", "order" => "V", "of" => "a", "parent" => "b"}
    }

    assert [%{children: [%{children: [%{children: [%{id: "in_a/in_b/in_a", children: []}]}]}]}, _] =
             Tree.nodes(design)
  end

  test "finds text that people can see, also in instances" do
    design = %{
      "part" => Map.merge(@frame, %{"part" => true}),
      "label" => Map.put(@text, "parent", "part"),
      "page" => @frame,
      "one" => %{
        "type" => "instance",
        "order" => "V",
        "of" => "part",
        "parent" => "page",
        "over:label:text" => "Buy now"
      },
      "secret" => Map.merge(@text, %{"parent" => "page", "hidden" => true, "text" => "Draft"})
    }

    assert Design.text(design) == "Buy now\nHello"

    assert design |> Design.preview() |> Map.keys() |> Enum.sort() ==
             ~w(label one page part secret)
  end
end
