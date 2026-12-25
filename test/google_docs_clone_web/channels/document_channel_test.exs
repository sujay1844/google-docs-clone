defmodule GoogleDocsCloneWeb.DocumentChannelTest do
  use GoogleDocsCloneWeb.ChannelCase

  alias GoogleDocsClone.{Repo, Documents, DocumentServer}
  alias GoogleDocsClone.Accounts.User

  setup do
    doc_id = "doc-" <> Integer.to_string(System.unique_integer([:positive]))

    {:ok, %{revision: base}} = DocumentServer.snapshot(doc_id)

    on_exit(fn ->
      case Registry.lookup(GoogleDocsClone.DocumentRegistry, doc_id) do
        [{pid, _}] -> GenServer.stop(pid)
        [] -> :ok
      end
    end)

    {:ok, _, sender} =
      GoogleDocsCloneWeb.DocumentSocket
      |> socket("user_a", %{})
      |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> doc_id, %{
        "client_id" => "client-a",
        "name" => "Ann"
      })

    %{sender: sender, doc_id: doc_id, base: base}
  end

  test "applying an insert broadcasts and updates revision", %{
    sender: sender,
    doc_id: doc_id,
    base: base
  } do
    push(sender, "operation", %{
      "delta" => %{"ops" => [%{"insert" => "Hi"}]},
      "revision" => base,
      "id" => "op-1"
    })

    assert_broadcast "operation", %{revision: new_rev, id: "op-1", delta: %{"ops" => _}}
    assert new_rev == base + 1

    doc = Repo.get!(Documents, doc_id)
    assert doc.revision == new_rev
    assert String.starts_with?(doc.content, "Hi")
  end

  test "two concurrent ops at the same base both converge", %{
    sender: sender,
    doc_id: doc_id,
    base: base
  } do
    push(sender, "operation", %{
      "delta" => %{"ops" => [%{"insert" => "X"}]},
      "revision" => base,
      "id" => "op-a"
    })

    assert_broadcast "operation", %{revision: rev_after_a, id: "op-a"}

    # Second op sent with the *stale* base; server must transform against the first.
    push(sender, "operation", %{
      "delta" => %{"ops" => [%{"insert" => "Y"}]},
      "revision" => base,
      "id" => "op-b"
    })

    assert_broadcast "operation", %{revision: rev_after_b, id: "op-b"}

    assert rev_after_b == rev_after_a + 1
    doc = Repo.get!(Documents, doc_id)
    assert doc.revision == rev_after_b
    # Both inserted characters survive.
    assert String.contains?(doc.content, "X")
    assert String.contains?(doc.content, "Y")
  end

  test "sync returns the operations after a revision", %{sender: sender, base: base} do
    for id <- ["op-1", "op-2"] do
      push(sender, "operation", %{
        "delta" => %{"ops" => [%{"insert" => id}]},
        "revision" => base,
        "id" => id
      })

      assert_broadcast "operation", %{id: ^id}
    end

    ref = push(sender, "sync", %{"revision" => base + 1})
    assert_reply ref, :ok, %{operations: [%{id: "op-2", revision: revision, delta: delta}]}
    assert revision == base + 2
    assert delta == %{"ops" => [%{"retain" => 4}, %{"insert" => "op-2"}]}
  end

  test "a resent operation is applied once", %{sender: sender, doc_id: doc_id, base: base} do
    payload = %{"delta" => %{"ops" => [%{"insert" => "Hi"}]}, "revision" => base, "id" => "op-1"}

    push(sender, "operation", payload)
    assert_broadcast "operation", %{id: "op-1"}
    push(sender, "operation", payload)
    refute_broadcast "operation", %{id: "op-1"}

    assert Repo.get!(Documents, doc_id).revision == base + 1
  end

  test "an unsupported delta is rejected without changing the document", %{
    sender: sender,
    doc_id: doc_id,
    base: base
  } do
    push(sender, "operation", %{
      "delta" => %{"ops" => [%{"insert" => %{"image" => "x"}}]},
      "revision" => base,
      "id" => "op-1"
    })

    assert_push "error", %{reason: "invalid_delta", id: "op-1"}
    assert Repo.get!(Documents, doc_id).revision == base
  end

  test "joining shares who is in the document" do
    assert_push "presence_state", %{"client-a" => %{metas: [%{name: "Ann", color: 0}]}}
  end

  test "people in the same document get different colors", %{doc_id: doc_id} do
    assert_push "presence_state", %{"client-a" => _}

    {:ok, _, _} =
      GoogleDocsCloneWeb.DocumentSocket
      |> socket("user_b", %{})
      |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> doc_id, %{
        "client_id" => "client-b",
        "name" => "Bob"
      })

    assert_push "presence_state", %{"client-b" => %{metas: [%{color: 1}]}}
  end

  test "joining without a name is refused", %{doc_id: doc_id} do
    assert {:error, %{reason: "client_id_and_name_required"}} =
             GoogleDocsCloneWeb.DocumentSocket
             |> socket("user_b", %{})
             |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> doc_id)
  end

  test "cursor positions are sent to the other clients", %{sender: sender, base: base} do
    range = %{"index" => 3, "length" => 2}
    push(sender, "cursor", %{"revision" => base, "range" => range, "extra" => "dropped"})

    assert_broadcast "cursor", cursor
    assert cursor == %{id: "client-a", revision: base, range: %{index: 3, length: 2}}
    refute_push "cursor", _
  end

  test "a title is saved, broadcast and included when syncing", %{
    sender: sender,
    doc_id: doc_id,
    base: base
  } do
    ref = push(sender, "title", %{"title" => "Trip plan"})
    assert_reply ref, :ok
    assert_broadcast "title", %{title: "Trip plan"}
    assert Repo.get!(Documents, doc_id).title == "Trip plan"

    ref = push(sender, "sync", %{"revision" => base})
    assert_reply ref, :ok, %{title: "Trip plan", operations: []}
  end

  test "long titles are cut", %{sender: sender, doc_id: doc_id} do
    ref = push(sender, "title", %{"title" => String.duplicate("é", 300)})
    assert_reply ref, :ok
    assert Repo.get!(Documents, doc_id).title == String.duplicate("é", 200)
  end

  test "a logged-in user joins under their account's name", %{doc_id: doc_id} do
    {:ok, _, _} =
      GoogleDocsCloneWeb.DocumentSocket
      |> socket("user_b", %{user: %User{id: 1, name: "Bob"}})
      |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> doc_id, %{
        "client_id" => "client-b",
        "name" => "Ann"
      })

    assert_push "presence_state", %{"client-b" => %{metas: [%{name: "Bob"}]}}
  end

  test "malformed payload pushes an error", %{sender: sender} do
    ref = push(sender, "operation", %{"nope" => true})
    _ = ref
    assert_push "error", %{reason: "malformed_operation"}
  end
end
