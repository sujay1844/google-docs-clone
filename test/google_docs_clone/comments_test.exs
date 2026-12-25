defmodule GoogleDocsClone.CommentsTest do
  use GoogleDocsClone.DataCase

  alias GoogleDocsClone.{Comments, DocumentServer}
  alias GoogleDocsClone.Comments.{Comment, Thread}

  setup do
    id = "doc-#{System.unique_integer([:positive])}"
    document_fixture(id)

    on_exit(fn ->
      for {pid, _} <- Registry.lookup(GoogleDocsClone.DocumentRegistry, id),
          do: GenServer.stop(pid)
    end)

    edit(id, [%{"insert" => "The quick brown fox"}])
    %{id: id}
  end

  test "threads stay with their text", %{id: id} do
    start(id, "quick")
    edit(id, [%{"insert" => "Look: "}])
    assert commented(id) == "quick"
    edit(id, [%{"retain" => 12}, %{"insert" => "ish"}])
    assert commented(id) == "quishick"
    edit(id, [%{"retain" => 10}, %{"insert" => "<"}, %{"retain" => 8}, %{"insert" => ">"}])
    assert commented(id) == "quishick"
    edit(id, [%{"retain" => 8}, %{"delete" => 5}])
    assert commented(id) == "ishick"
    assert Repo.one!(Thread).quote == "quick"
  end

  test "threads stay when their text is deleted", %{id: id} do
    start(id, "quick")
    edit(id, [%{"delete" => 12}])
    assert [%{length: 0, position: 0, quote: "quick"}] = Comments.list(id)
    edit(id, [%{"insert" => "new"}])
    assert [%{length: 0}] = Comments.list(id)
  end

  test "threads can be started on an older version of the text", %{id: id} do
    edit(id, [%{"insert" => "Look: "}])
    assert {:ok, %{position: 10, quote: "quick"}} = start(id, 1, 4, 5)
    edit(id, [%{"retain" => 10}, %{"delete" => 5}])
    assert {:error, "The text you want" <> _} = start(id, 1, 4, 5)
  end

  test "refuses places and comments that make no sense", %{id: id} do
    for {revision, position, length} <- [{9, 0, 1}, {1, -1, 2}, {1, 0, 0}, {1, 18, 9}] do
      assert {:error, _} = start(id, revision, position, length)
    end

    place = %{revision: 1, position: 0, length: 3}

    assert {:error, "Write" <> _} =
             Comments.start(id, place, %Comment{author: "Ann", body: " \n"})

    long = %Comment{author: "Ann", body: String.duplicate("x", 5001)}
    assert {:error, "This comment is too long"} = Comments.start(id, place, long)
    assert Comments.list(id) == []
  end

  test "replying reopens a thread, and deleting its first comment removes it", %{id: id} do
    {:ok, thread} = start(id, "quick")
    {:ok, thread} = Comments.set_resolved(thread, true)
    {:ok, thread} = Comments.reply(thread, %Comment{author: "Bob", body: "Why?"})

    assert %{resolved: false, comments: [%{author: "Ann"} = first, %{body: "Why?"} = reply]} =
             thread

    {:ok, thread} = Comments.delete(thread, reply)
    assert [%{author: "Ann"}] = thread.comments
    assert {:ok, nil} = Comments.delete(thread, first)
    assert Comments.list(id) == []
    assert Repo.all(Comment) == []
  end

  defp start(id, text) do
    {:ok, %{delta: delta, revision: revision}} = DocumentServer.snapshot(id)
    [before, _] = delta |> GoogleDocsClone.Delta.text() |> String.split(text)
    start(id, revision, String.length(before), String.length(text))
  end

  defp start(id, revision, position, length) do
    place = %{revision: revision, position: position, length: length}
    Comments.start(id, place, %Comment{author: "Ann", body: "Hm"})
  end

  defp commented(id) do
    [%{position: position, length: length}] = Comments.list(id)
    {:ok, %{delta: delta}} = DocumentServer.snapshot(id)
    GoogleDocsClone.Delta.text(delta, position, length)
  end

  defp edit(id, ops) do
    {:ok, %{revision: revision}} = DocumentServer.snapshot(id)
    op_id = "op-#{System.unique_integer()}"
    :ok = DocumentServer.apply_delta(id, op_id, %{"ops" => ops}, revision)
  end
end
