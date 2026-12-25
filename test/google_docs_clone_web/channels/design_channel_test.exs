defmodule GoogleDocsCloneWeb.DesignChannelTest do
  use GoogleDocsCloneWeb.ChannelCase

  alias GoogleDocsClone.{Accounts, Documents, DocumentServer, Sharing}
  alias GoogleDocsClone.Design.Starters

  setup do
    [ann, bob] =
      for name <- ~w(ann bob),
          do: Accounts.save_user(%{google_id: name, email: "#{name}@example.com", name: name})

    %{id: id} = Documents.create(ann, "Poster", Starters.blank(), "design")
    :ok = Sharing.set_member(id, bob.email, "viewer")
    {:ok, _, owner} = join_as(id, ann)
    {:ok, _, viewer} = join_as(id, bob)
    %{id: id, owner: owner, viewer: viewer}
  end

  defp join_as(id, user) do
    GoogleDocsCloneWeb.DocumentSocket
    |> socket(user.name, %{user: user})
    |> subscribe_and_join(GoogleDocsCloneWeb.DocumentChannel, "document:" <> id, %{
      "client_id" => user.name,
      "name" => user.name
    })
  end

  defp operation(change, id), do: %{"delta" => change, "revision" => 0, "id" => id}

  @circle %{"type" => "ellipse", "parent" => "page", "order" => "V", "w" => 50, "h" => 50}

  test "changes are merged, and only valid ones", %{id: id, owner: owner, viewer: viewer} do
    push(owner, "operation", operation(%{"a" => %{"new" => @circle}}, "one"))
    assert_broadcast "operation", %{revision: 1, id: "one"}
    push(owner, "operation", operation(%{"page" => %{"set" => %{"w" => 390}}}, "two"))
    assert_broadcast "operation", %{revision: 2, id: "two"}
    {:ok, %{delta: design}} = DocumentServer.snapshot(id)
    assert %{"a" => @circle, "page" => %{"w" => 390}} = design

    for change <- [
          %{"ops" => [%{"insert" => "Hi"}]},
          %{"a" => %{"set" => %{"fill" => "red;background:url(//evil)"}}},
          %{"a" => %{"set" => %{"link" => "javascript:alert(1)"}}},
          %{"b" => %{"new" => %{"type" => "script"}}}
        ] do
      push(owner, "operation", operation(change, "bad"))
      assert_push "error", %{reason: "invalid_delta", id: "bad"}
    end

    push(viewer, "operation", operation(%{"a" => %{"del" => true}}, "three"))
    assert_push "error", %{reason: "forbidden", id: "three"}
    assert {:ok, %{delta: ^design}} = DocumentServer.snapshot(id)
  end

  test "others see an editor's drag, but nothing that a viewer makes up", context do
    %{owner: owner, viewer: viewer} = context
    draft = %{"page" => %{"set" => %{"x" => 50}}}
    cursor = %{"at" => [1, 2], "selection" => ["page"], "draft" => draft}

    push(owner, "cursor", cursor)
    assert_broadcast "cursor", %{id: "ann", at: [1, 2], selection: ["page"], draft: ^draft}
    push(viewer, "cursor", cursor)
    assert_broadcast "cursor", %{id: "bob", at: [1, 2], draft: nil}

    push(owner, "cursor", %{
      cursor
      | "at" => "here",
        "selection" => [1, "a"],
        "draft" => %{"page" => 1}
    })

    assert_broadcast "cursor", %{at: nil, selection: ["a"], draft: nil}
  end

  test "nobody is without a name" do
    %{id: id} = Documents.create(nil, "", Starters.blank(), "design")
    join = %{"client_id" => "c", "name" => "  "}
    socket = socket(GoogleDocsCloneWeb.DocumentSocket, "c", %{user: nil})

    {:ok, _, socket} =
      subscribe_and_join(socket, GoogleDocsCloneWeb.DocumentChannel, "document:" <> id, join)

    push(socket, "comment:start", %{"x" => 1, "y" => 1, "body" => "Hi"})
    assert_broadcast "thread", %{comments: [%{author: "Someone"}]}
  end

  test "comments are about a place in a layer", %{owner: owner} do
    comment = %{"x" => 0.5, "y" => 0.25, "layer" => "page", "body" => "Larger?"}
    ref = push(owner, "comment:start", comment)
    assert_reply ref, :ok, %{id: id}
    assert_broadcast "thread", %{id: ^id, layer: "page", x: 0.5, y: 0.25}
    ref = push(owner, "sync", %{"revision" => 0})
    assert_reply ref, :ok, %{threads: [%{id: ^id, layer: "page"}]}
  end

  test "only the owner publishes", %{owner: owner, viewer: viewer} do
    ref = push(viewer, "site:publish", %{})
    assert_reply ref, :error, %{reason: "forbidden"}
    ref = push(owner, "site", %{})
    assert_reply ref, :ok, %{path: nil}
    ref = push(owner, "site:publish", %{})
    assert_reply ref, :ok, %{path: "/p/poster-" <> _, revision: 0}
    ref = push(owner, "site:unpublish", %{})
    assert_reply ref, :ok, %{path: nil}
  end
end
