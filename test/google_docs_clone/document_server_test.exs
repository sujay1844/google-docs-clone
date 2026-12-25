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
end
