defmodule GoogleDocsClone.Sharing do
  @moduledoc """
  Who can do what with a document. People get the highest role of what the link gives
  to everyone, and what they were given by email address. The owner can do everything.
  """

  import Ecto.Query

  alias GoogleDocsClone.{DocumentMember, Documents, Repo}
  alias GoogleDocsClone.Accounts.User

  # From the least to the most access.
  @roles ~w(viewer commenter editor)
  @max_members 100
  @email ~r/^[^\s@]+@[^\s@]+\.[^\s@]+$/

  @doc "The role of a user, or of someone who isn't logged in. It's nil without access."
  def role(document_id, user) do
    document_id |> access(user) |> Repo.one() |> highest_role(user)
  end

  def can_edit?(role), do: role in ~w(owner editor)

  @doc """
  Everyone can see websites, so there has to be someone who's responsible for them. Where
  nobody can log in, documents have no owner.
  """
  def can_publish?(role, login?), do: role == "owner" or (can_edit?(role) and not login?)

  def can_comment?(role), do: role == "commenter" or can_edit?(role)

  @doc "Limits a query for documents to those that the user can open."
  def visible(query, user) do
    email = email(user)
    shared = from m in DocumentMember, where: m.email == ^email, select: m.document_id
    open = dynamic([d], not is_nil(d.link_role) or d.id in subquery(shared))

    query
    |> where([d], is_nil(d.trashed_at))
    |> where(^if(user, do: dynamic([d], d.owner_id == ^user.id or ^open), else: open))
  end

  @doc "What the owner sees when sharing a document."
  def settings(document_id) do
    members =
      Repo.all(
        from m in DocumentMember,
          where: m.document_id == ^document_id,
          order_by: [m.inserted_at, m.email],
          select: map(m, [:email, :role])
      )

    %{link_role: Repo.get!(Documents, document_id).link_role, members: members}
  end

  @doc "Changes what everyone with the link can do. Without a role, the link does nothing."
  def set_link_role(document_id, role) when role in [nil | @roles] do
    Repo.update_all(from(d in Documents, where: d.id == ^document_id), set: [link_role: role])
    :ok
  end

  def set_link_role(_document_id, _role), do: {:error, "That isn't possible"}

  @doc "Shares a document with an email address, changes their role, or stops sharing."
  def set_member(document_id, email, nil) do
    Repo.delete_all(member(document_id, normalize(email)))
    :ok
  end

  def set_member(document_id, email, role) when role in @roles do
    email = normalize(email)

    cond do
      not (email =~ @email and byte_size(email) <= 254) ->
        {:error, "That isn't an email address"}

      email == owner_email(document_id) ->
        {:error, "You already own this document"}

      full?(document_id) and not Repo.exists?(member(document_id, email)) ->
        {:error, "A document can be shared with #{@max_members} people"}

      true ->
        Repo.insert!(%DocumentMember{document_id: document_id, email: email, role: role},
          on_conflict: {:replace, [:role, :updated_at]},
          conflict_target: [:document_id, :email]
        )

        :ok
    end
  end

  def set_member(_document_id, _email, _role), do: {:error, "That isn't possible"}

  defp access(document_id, user) do
    from d in Documents,
      left_join: m in DocumentMember,
      on: m.document_id == d.id and m.email == ^email(user),
      where: d.id == ^document_id and is_nil(d.trashed_at),
      select: {d.owner_id, d.link_role, m.role}
  end

  @doc "Whether a user owns a document, also when it's in the trash."
  def owner?(_document_id, nil), do: false

  def owner?(document_id, user),
    do: Repo.exists?(from d in Documents, where: d.id == ^document_id and d.owner_id == ^user.id)

  defp highest_role(nil, _user), do: nil
  defp highest_role({owner_id, _, _}, %{id: owner_id}), do: "owner"

  defp highest_role({_, link_role, member_role}, _user),
    do: @roles |> Enum.reverse() |> Enum.find(&(&1 in [link_role, member_role]))

  defp member(document_id, email) do
    from m in DocumentMember, where: m.document_id == ^document_id and m.email == ^email
  end

  defp full?(document_id) do
    members = from m in DocumentMember, where: m.document_id == ^document_id
    Repo.aggregate(members, :count) >= @max_members
  end

  defp owner_email(document_id) do
    from(d in Documents,
      join: u in User,
      on: u.id == d.owner_id,
      where: d.id == ^document_id,
      select: u
    )
    |> Repo.one()
    |> email()
  end

  defp email(nil), do: ""
  defp email(user), do: normalize(user.email)

  defp normalize(email), do: email |> String.trim() |> String.downcase()
end
