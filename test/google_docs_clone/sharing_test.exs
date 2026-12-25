defmodule GoogleDocsClone.SharingTest do
  use GoogleDocsClone.DataCase

  alias GoogleDocsClone.{Accounts, Documents, Sharing}

  setup do
    [ann, bob] =
      for name <- ~w(ann bob),
          do: Accounts.save_user(%{google_id: name, email: "#{name}@example.com", name: name})

    %{ann: ann, bob: bob}
  end

  test "a new document is only for its owner", %{ann: ann, bob: bob} do
    %{id: id} = Documents.create(ann)
    assert Sharing.role(id, ann) == "owner"
    assert Sharing.role(id, bob) == nil
    assert Sharing.role(id, nil) == nil
  end

  test "a document made without an account can be edited by anyone", %{ann: ann} do
    %{id: id} = Documents.create(nil)
    assert Sharing.role(id, ann) == "editor"
    assert Sharing.role(id, nil) == "editor"
    assert Sharing.role("missing", ann) == nil
  end

  test "people get the highest role they were given", %{ann: ann, bob: bob} do
    %{id: id} = Documents.create(ann)

    for {link, member, role} <- [
          {nil, "viewer", "viewer"},
          {"viewer", "editor", "editor"},
          {"editor", "viewer", "editor"},
          {"viewer", nil, "viewer"},
          {nil, nil, nil}
        ] do
      :ok = Sharing.set_link_role(id, link)
      :ok = Sharing.set_member(id, bob.email, member)
      assert Sharing.role(id, bob) == role
      assert Sharing.role(id, nil) == link
      assert Sharing.role(id, ann) == "owner"
    end
  end

  test "email addresses match whatever their case", %{ann: ann, bob: bob} do
    %{id: id} = Documents.create(ann)
    :ok = Sharing.set_member(id, " Bob@Example.COM ", "viewer")
    assert Sharing.role(id, %{bob | email: "BOB@example.com"}) == "viewer"
    :ok = Sharing.set_member(id, "bob@example.com", "editor")
    assert %{members: [%{email: "bob@example.com", role: "editor"}]} = Sharing.settings(id)
  end

  test "refuses what makes no sense", %{ann: ann} do
    %{id: id} = Documents.create(ann)
    assert {:error, "That isn't an email address"} = Sharing.set_member(id, "bob", "viewer")
    assert {:error, "You already own" <> _} = Sharing.set_member(id, "Ann@example.com", "viewer")
    for role <- ["owner", "", 1], do: assert({:error, _} = Sharing.set_link_role(id, role))
    assert {:error, _} = Sharing.set_member(id, "bob@example.com", "owner")

    for n <- 1..100, do: :ok = Sharing.set_member(id, "#{n}@example.com", "viewer")
    assert {:error, "A document can be" <> _} = Sharing.set_member(id, "x@example.com", "viewer")
    assert :ok = Sharing.set_member(id, "1@example.com", "editor")
  end
end
