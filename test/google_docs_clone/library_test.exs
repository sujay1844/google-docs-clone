defmodule GoogleDocsClone.LibraryTest do
  use GoogleDocsClone.DataCase

  alias GoogleDocsClone.{Accounts, Documents, DocumentServer, DocumentVisit, Library}
  alias GoogleDocsClone.{Markdown, Sharing}

  setup do
    [ann, bob] =
      for name <- ["ann", "bob"],
          do: Accounts.save_user(%{google_id: name, email: "#{name}@example.com", name: name})

    %{ann: ann, bob: bob}
  end

  defp ids(viewer, view \\ nil, search \\ ""),
    do: viewer |> Library.list(view, search) |> Map.fetch!(:documents) |> Enum.map(& &1.id)

  test "lists leave out documents that someone can't open any more", %{ann: ann, bob: bob} do
    [private, by_email, by_link] = for _ <- 1..3, do: Documents.create(ann, "Plan").id
    :ok = Sharing.set_member(by_email, bob.email, "viewer")
    :ok = Sharing.set_link_role(by_link, "viewer")

    ids = [private, by_email, by_link]
    for user <- [ann, bob], do: DocumentVisit.record(user, ids)
    assert ids(ann) == ids
    assert ids(bob) == [by_email, by_link]
    assert ids(ids) == [by_link]
    assert Documents.existing(ids) == [by_link]
    assert ids([]) == []
  end

  test "documents show up in the right views", %{ann: ann, bob: bob} do
    [mine, shared, stranger] = for user <- [ann, bob, bob], do: Documents.create(user, "Plan").id
    :ok = Sharing.set_member(shared, ann.email, "viewer")

    assert Enum.sort(ids(ann)) == Enum.sort([mine, shared])
    assert ids(ann, "owned") == [mine]
    assert ids(ann, "shared") == [shared]
    assert stranger in ids(bob)
    assert [%{owner: "bob", owned?: false}] = Library.list(ann, "shared").documents

    Documents.trash(mine)
    Documents.trash(shared)
    assert {ids(ann), ids(ann, "trash")} == {[], [mine]}
    assert ids(bob, "trash") == [shared]

    Documents.restore(mine)
    assert {ids(ann), ids(ann, "trash")} == {[mine], []}
  end

  test "documents without a title go by their first line", %{ann: ann} do
    %{id: id} = Documents.create(ann)
    title = fn -> hd(Library.list(ann).documents).title end
    assert Library.list(ann).documents == []

    insert = %{"ops" => [%{"insert" => "\n  Trip to Lisbon \nWe leave on Friday"}]}
    :ok = DocumentServer.apply_delta(id, "op-1", insert, 0, %{user_id: ann.id, name: "Ann"})
    assert title.() == "Trip to Lisbon"

    :ok = DocumentServer.set_title(id, "Holiday")
    assert title.() == "Holiday"
  end

  test "documents that nobody wrote anything in are left out", %{ann: ann, bob: bob} do
    [unused, shared, cleared] = for _ <- 1..3, do: Documents.create(ann).id
    :ok = Sharing.set_member(shared, bob.email, "viewer")

    for {id, delta} <- [{"a", %{"insert" => "x"}}, {"b", %{"delete" => 1}}] do
      revision = if id == "a", do: 0, else: 1
      :ok = DocumentServer.apply_delta(cleared, id, %{"ops" => [delta]}, revision)
    end

    assert Enum.sort(ids(ann)) == Enum.sort([shared, cleared])
    assert ids(bob) == [shared]
    assert ids([unused]) == []
  end

  test "documents that were taken off the list come back when they're opened", %{bob: bob} do
    %{id: id} = Documents.create(nil, "Plan")
    DocumentVisit.record(bob, [id])
    DocumentVisit.hide(bob, id)
    assert ids(bob) == []
    DocumentVisit.record(bob, [id])
    assert ids(bob) == [id]
  end

  test "searching finds all words in titles and text, whatever their case", %{ann: ann, bob: bob} do
    create = fn title, text -> Documents.create(ann, title, Markdown.plain(text)).id end
    trip = create.("Trip to Zürich", "We leave on Friday morning")
    école = create.("Notes", "L'École est fermée")
    odd = create.("100%", "under_score back\\slash")

    assert ids(ann, nil, "friday TRIP") == [trip]
    assert ids(ann, nil, "friday école") == []
    assert ids(ann, nil, "ÉCOLE") == [école]
    assert ids(ann, nil, "ZÜRICH") == [trip]
    for search <- ["100%", "%", "_", "\\"], do: assert(ids(ann, nil, search) == [odd])
    assert ids(ann, nil, "' OR 1=1 --") == []
    assert ids(bob, nil, "friday") == []

    Documents.trash(trip)
    assert {ids(ann, nil, "friday"), ids(ann, "trash", "friday")} == {[], [trip]}
  end

  test "search results show the text around the first match", %{ann: ann} do
    text = String.duplicate("é ", 500) <> "the Plan\nis (a) plan" <> String.duplicate(" x", 500)
    Documents.create(ann, "Long", Markdown.plain(text))

    assert [%{found: [{before, false}, {"Plan", true}, {" is (a) ", false}, {"plan", true} | _]}] =
             Library.list(ann, nil, "plan").documents

    assert String.ends_with?(before, "é the ")
    assert String.length(before) in 30..40
    assert [%{found: nil}] = Library.list(ann, nil, "long").documents
  end

  test "previews are the start of a document, and follow edits" do
    long = Enum.map_join(1..100, "\n\n", &"Line #{&1}")
    %{id: id} = Documents.create(nil, "", Markdown.to_delta("# Title\n\n" <> long))
    text = fn -> [id] |> Library.list() |> get_in([:documents, Access.at(0), :preview]) end
    assert %{"ops" => [%{"insert" => "Title"}, %{"attributes" => %{"header" => 1}} | _]} = text.()
    assert GoogleDocsClone.Delta.text(text.()) |> String.ends_with?("Line 29\n")

    :ok = DocumentServer.apply_delta(id, "a", %{"ops" => [%{"insert" => "New "}]}, 0)
    assert "New Title" <> _ = GoogleDocsClone.Delta.text(text.())
  end

  test "documents from before previews show their text" do
    document_fixture("old", delta: nil, content: "Some *text*")

    assert [%{preview: %{"ops" => [%{"insert" => "Some *text*\n"}]}}] =
             Library.list(["old"]).documents
  end
end
