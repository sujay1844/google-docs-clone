defmodule GoogleDocsCloneWeb.DocumentChannelTest do
  use GoogleDocsCloneWeb.ChannelCase

  alias GoogleDocsClone.{Accounts, Repo, Documents, DocumentServer, Sharing}
  alias GoogleDocsClone.Accounts.User

  setup do
    doc_id = "doc-" <> Integer.to_string(System.unique_integer([:positive]))

    document_fixture(doc_id)
    {:ok, %{revision: base}} = DocumentServer.snapshot(doc_id)

    on_exit(fn ->
      case Registry.lookup(GoogleDocsClone.DocumentRegistry, doc_id) do
        [{pid, _}] -> GenServer.stop(pid)
        [] -> :ok
      end
    end)

    {:ok, _, sender} =
      GoogleDocsCloneWeb.DocumentSocket
      |> socket("user_a", %{user: nil})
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

  test "only people who can edit see text that was deleted", context do
    %{sender: sender, doc_id: doc_id, base: base} = context
    insert = %{"ops" => [%{"insert" => "secret public"}]}
    :ok = DocumentServer.apply_delta(doc_id, "op-1", insert, base)
    :ok = DocumentServer.apply_delta(doc_id, "op-2", %{"ops" => [%{"delete" => 7}]}, base + 1)
    :ok = Sharing.set_link_role(doc_id, "viewer")
    broadcast_from!(%{sender | channel_pid: self()}, "access_changed", %{})
    assert_push "access", %{role: "viewer"}

    ref = push(sender, "sync", %{"revision" => base})
    assert_reply ref, :ok, %{operations: [first, last]}
    assert [first.revision, last.revision] == [base + 1, base + 2]
    assert first.delta == %{"ops" => []}
    assert last.delta == %{"ops" => [%{"insert" => "public"}]}
  end

  test "an edit that couldn't be saved can be sent again", context do
    %{sender: sender, doc_id: doc_id, base: base} = context
    Process.unlink(sender.channel_pid)
    monitor = Process.monitor(sender.channel_pid)
    edit = %{"ops" => [%{"insert" => "Hi"}]}

    full =
      "CREATE TRIGGER full BEFORE INSERT ON operations BEGIN SELECT RAISE(ABORT, 'full'); END"

    Repo.query!(full)

    push(sender, "operation", %{"delta" => edit, "revision" => base, "id" => "op-1"})
    assert_receive {:DOWN, ^monitor, _, _, :not_saved}
    refute_push "error", _

    Repo.query!("DROP TRIGGER full")
    assert :ok = DocumentServer.apply_delta(doc_id, "op-1", edit, base)
    assert {:ok, %{revision: revision}} = DocumentServer.snapshot(doc_id)
    assert revision == base + 1
  end

  test "documents can't grow forever, but large ones can shrink", %{doc_id: doc_id, base: base} do
    insert = &%{"ops" => [%{"insert" => String.duplicate("a", &1)}]}
    assert :ok = DocumentServer.apply_delta(doc_id, "1", insert.(4_900_000), base)

    assert {:error, :document_too_large} =
             DocumentServer.apply_delta(doc_id, "2", insert.(200_000), base + 1)

    assert :ok = DocumentServer.apply_delta(doc_id, "3", %{"ops" => [%{"delete" => 9}]}, base + 1)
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
      |> socket("user_b", %{user: nil})
      |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> doc_id, %{
        "client_id" => "client-b",
        "name" => "Bob"
      })

    assert_push "presence_state", %{"client-b" => %{metas: [%{color: 1}]}}
  end

  test "joining without a name is refused", %{doc_id: doc_id} do
    assert {:error, %{reason: "client_id_and_name_required"}} =
             GoogleDocsCloneWeb.DocumentSocket
             |> socket("user_b", %{user: nil})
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
      |> socket("user_b", %{user: %User{id: 1, name: "Bob", email: "bob@example.com"}})
      |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> doc_id, %{
        "client_id" => "client-b",
        "name" => "Ann"
      })

    assert_push "presence_state", %{"client-b" => %{metas: [%{name: "Bob"}]}}
  end

  describe "with a private document" do
    setup do
      [ann, bob] =
        for name <- ~w(ann bob),
            do: Accounts.save_user(%{google_id: name, email: "#{name}@example.com", name: name})

      %{private_id: Documents.create(ann).id, ann: ann, bob: bob}
    end

    test "only people with access can join", %{private_id: id, ann: ann, bob: bob} do
      assert {:ok, %{role: "owner"}, _} = join_as(id, ann)
      for user <- [bob, nil], do: assert({:error, %{reason: "no_access"}} = join_as(id, user))
      assert {:error, %{reason: "no_access"}} = join_as("missing", ann)

      :ok = Sharing.set_member(id, bob.email, "viewer")
      assert {:ok, %{role: "viewer"}, _} = join_as(id, bob)
    end

    test "viewers can't change anything", %{private_id: id, bob: bob} do
      :ok = Sharing.set_member(id, bob.email, "viewer")
      {:ok, _, socket} = join_as(id, bob)

      push(socket, "operation", %{
        "delta" => %{"ops" => [%{"insert" => "x"}]},
        "revision" => 0,
        "id" => "op-1"
      })

      assert_push "error", %{reason: "forbidden", id: "op-1"}

      for {event, payload} <- [
            {"title", %{"title" => "x"}},
            {"sharing", %{}},
            {"sharing:link", %{"role" => "editor"}},
            {"sharing:member", %{"email" => "c@example.com", "role" => "editor"}}
          ] do
        ref = push(socket, event, payload)
        assert_reply ref, :error, %{reason: "forbidden"}
      end

      assert %{revision: 0, title: "", link_role: nil} = Repo.get!(Documents, id)
      ref = push(socket, "sync", %{"revision" => 0})
      assert_reply ref, :ok, %{operations: []}
    end

    test "commenters can comment but not edit", %{private_id: id, ann: ann, bob: bob} do
      :ok = DocumentServer.apply_delta(id, "op-0", %{"ops" => [%{"insert" => "Hello"}]}, 0)
      {:ok, _, owner} = join_as(id, ann)
      start = %{"revision" => 1, "index" => 0, "length" => 5, "body" => "Hm"}
      ref = push(owner, "comment:start", start)
      assert_reply ref, :ok, %{id: ann_thread}
      assert_broadcast "thread", %{quote: "Hello", comments: [%{id: ann_comment, author: "ann"}]}

      :ok = Sharing.set_member(id, bob.email, "viewer")
      {:ok, _, socket} = join_as(id, bob)
      ref = push(socket, "comment:start", start)
      assert_reply ref, :error, %{reason: "forbidden"}

      :ok = Sharing.set_member(id, bob.email, "commenter")
      {:ok, _, socket} = join_as(id, bob)
      ref = push(socket, "title", %{"title" => "x"})
      assert_reply ref, :error, %{reason: "forbidden"}
      ref = push(socket, "comment:reply", %{"thread" => ann_thread, "body" => "Yes"})
      assert_reply ref, :ok
      assert_broadcast "thread", %{comments: [_, %{id: bob_comment, author: "bob", body: "Yes"}]}

      for {event, payload} <- [
            {"comment:resolve", %{"resolved" => true}},
            {"comment:delete", %{"comment" => ann_comment}},
            {"comment:delete", %{"comment" => -1}}
          ] do
        ref = push(socket, event, Map.put(payload, "thread", ann_thread))
        assert_reply ref, :error, %{reason: "You can't do that"}
      end

      ref = push(socket, "comment:delete", %{"thread" => ann_thread, "comment" => bob_comment})
      assert_reply ref, :ok
      ref = push(owner, "comment:delete", %{"thread" => ann_thread, "comment" => ann_comment})
      assert_reply ref, :ok
      assert_broadcast "thread_deleted", %{id: ^ann_thread}
    end

    test "comments of another document can't be reached", %{sender: sender, private_id: id} do
      :ok = DocumentServer.apply_delta(id, "op-0", %{"ops" => [%{"insert" => "Hello"}]}, 0)
      place = %{revision: 1, position: 0, length: 5}

      {:ok, thread} =
        GoogleDocsClone.Comments.start(id, place, %GoogleDocsClone.Comments.Comment{
          author: "Ann",
          body: "Secret"
        })

      ref = push(sender, "comment:reply", %{"thread" => thread.id, "body" => "Hi"})
      assert_reply ref, :error, %{reason: "This comment was deleted"}
    end

    test "editors can't change who has access", %{private_id: id, bob: bob} do
      :ok = Sharing.set_member(id, bob.email, "editor")
      {:ok, _, socket} = join_as(id, bob)
      ref = push(socket, "title", %{"title" => "Mine"})
      assert_reply ref, :ok
      ref = push(socket, "sharing:link", %{"role" => "editor"})
      assert_reply ref, :error, %{reason: "forbidden"}
    end

    test "losing access ends the connection", %{private_id: id, ann: ann, bob: bob} do
      Process.flag(:trap_exit, true)
      {:ok, _, owner} = join_as(id, ann)
      ref = push(owner, "sharing:member", %{"email" => bob.email, "role" => "editor"})
      assert_reply ref, :ok, %{members: [%{email: "bob@example.com", role: "editor"}]}
      {:ok, _, %{channel_pid: pid}} = join_as(id, bob)

      ref = push(owner, "sharing:member", %{"email" => bob.email, "role" => "viewer"})
      assert_reply ref, :ok, _
      assert_push "access", %{role: "viewer"}

      ref = push(owner, "sharing:member", %{"email" => bob.email, "role" => nil})
      assert_reply ref, :ok, %{members: []}
      assert_push "access", %{role: nil}
      assert_receive {:EXIT, ^pid, _}
    end

    defp join_as(id, user) do
      GoogleDocsCloneWeb.DocumentSocket
      |> socket("user", %{user: user})
      |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> id, %{
        "client_id" => "client-#{System.unique_integer()}",
        "name" => "Someone"
      })
    end
  end

  test "malformed payload pushes an error", %{sender: sender} do
    ref = push(sender, "operation", %{"nope" => true})
    _ = ref
    assert_push "error", %{reason: "malformed_operation"}
  end
end
