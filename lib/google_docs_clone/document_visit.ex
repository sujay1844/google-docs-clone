defmodule GoogleDocsClone.DocumentVisit do
  @moduledoc "When a user last opened a document. This is what their document list shows."

  use Ecto.Schema
  import Ecto.Query

  alias GoogleDocsClone.{Documents, Repo, Sharing}

  @primary_key false
  schema "document_visits" do
    field :user_id, :id, primary_key: true
    field :document_id, :string, primary_key: true
    field :visited_at, :utc_datetime_usec
  end

  @doc "Puts these existing documents at the top of the user's list, in the given order."
  def record(user, document_ids) do
    now = DateTime.utc_now()

    visits =
      for {id, index} <- Enum.with_index(document_ids) do
        %{user_id: user.id, document_id: id, visited_at: DateTime.add(now, -index, :microsecond)}
      end

    Repo.insert_all(__MODULE__, visits,
      on_conflict: {:replace, [:visited_at]},
      conflict_target: [:user_id, :document_id]
    )

    :ok
  end

  @doc "The documents a user has opened and still can, latest first and without their content."
  def documents(user) do
    from(d in Documents,
      join: v in __MODULE__,
      on: d.id == v.document_id,
      where: v.user_id == ^user.id,
      order_by: [desc: v.visited_at],
      select: struct(d, [:id, :title, :updated_at])
    )
    |> Sharing.visible(user)
    |> Repo.all()
  end
end
