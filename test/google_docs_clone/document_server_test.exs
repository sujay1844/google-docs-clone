defmodule GoogleDocsClone.DocumentServerTest do
  use GoogleDocsClone.DataCase

  alias GoogleDocsClone.{Delta, Documents, DocumentServer}

  @markdown "# Trip\n\nBring **water**\n\n* [x] Tickets\n"

  setup do
    id = "doc-#{System.unique_integer([:positive])}"

    on_exit(fn ->
      for {pid, _} <- Registry.lookup(GoogleDocsClone.DocumentRegistry, id),
          do: GenServer.stop(pid)
    end)

    %{id: id}
  end

  test "Markdown documents from before rich text are converted once", %{id: id} do
    Repo.insert!(%Documents{id: id, title: "Trip", content: @markdown, revision: 7})

    assert {:ok, %{revision: 8, title: "Trip", delta: delta}} = DocumentServer.snapshot(id)
    assert Delta.text(delta) == "Trip\nBring water\nTickets\n"
    assert %{"attributes" => %{"header" => 1}, "insert" => "\n"} in delta["ops"]

    [{pid, _}] = Registry.lookup(GoogleDocsClone.DocumentRegistry, id)
    GenServer.stop(pid)
    assert {:ok, %{revision: 8, delta: ^delta}} = DocumentServer.snapshot(id)
  end

  test "the original of a converted document is kept", %{id: id} do
    Repo.insert!(%Documents{id: id, content: @markdown, revision: 7})
    {:ok, %{delta: delta}} = DocumentServer.snapshot(id)

    document = Repo.get!(Documents, id)
    base = Jason.decode!(document.base)
    assert document.base_revision == 7
    assert Delta.text(base) == @markdown

    assert [%{revision: 8, delta: change}] = DocumentServer.operations_since(id, 7)
    assert Delta.apply(base, change) == {:ok, delta}
  end

  test "documents without text are converted too", %{id: id} do
    Repo.insert!(%Documents{id: id, content: nil, revision: 0})
    assert {:ok, %{delta: %{"ops" => [%{"insert" => "\n"}]}}} = DocumentServer.snapshot(id)
  end

  describe "restore/3" do
    setup %{id: id} do
      Repo.insert!(%Documents{id: id, content: @markdown, revision: 7})
      {:ok, %{delta: converted}} = DocumentServer.snapshot(id)
      edit(id, 8, [%{"retain" => 4}, %{"insert" => " plan"}])
      edit(id, 9, [%{"delete" => 4}, %{"retain" => 6, "attributes" => %{"header" => 2}}])
      %{converted: converted}
    end

    test "brings back any version, as a new edit", %{id: id, converted: converted} do
      {:ok, %{delta: latest}} = DocumentServer.snapshot(id)

      for {revision, text, expected} <- [
            {8, "Trip\nBring water\nTickets\n", converted},
            {9, "Trip plan\nBring water\nTickets\n", nil},
            {10, " plan\nBring water\nTickets\n", latest},
            {7, @markdown, nil}
          ] do
        {:ok, %{revision: before}} = DocumentServer.snapshot(id)
        :ok = DocumentServer.restore(id, revision, %{name: "Ann"})
        assert {:ok, %{delta: delta, revision: now}} = DocumentServer.snapshot(id)
        assert now == before + 1
        assert Delta.text(delta) == text
        if expected, do: assert(delta == expected)
      end

      assert %{author: "Ann"} = DocumentServer.history(id).operations |> List.last()
    end

    test "does nothing when that's how it is already", %{id: id} do
      :ok = DocumentServer.restore(id, 10, %{name: "Ann"})
      assert {:ok, %{revision: 10}} = DocumentServer.snapshot(id)
    end
  end

  test "the history leads to the document", %{id: id} do
    document_fixture(id)
    :ok = DocumentServer.apply_delta(id, "a", insert("Hi"), 0, %{user_id: nil, name: "Ann"})
    :ok = DocumentServer.apply_delta(id, "b", insert("Yo "), 1, %{user_id: nil, name: "Bob"})

    %{base: base, operations: operations} = DocumentServer.history(id)
    assert Enum.map(operations, & &1.author) == ["Ann", "Bob"]
    change = operations |> Enum.map(& &1.delta) |> Delta.compose_all()
    {:ok, %{delta: delta}} = DocumentServer.snapshot(id)
    assert Delta.apply(base, change) == {:ok, delta}
  end

  defp insert(text), do: %{"ops" => [%{"insert" => text}]}

  defp edit(id, revision, ops),
    do: :ok = DocumentServer.apply_delta(id, "op-#{revision}", %{"ops" => ops}, revision)
end
