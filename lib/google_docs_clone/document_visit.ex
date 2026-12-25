defmodule GoogleDocsClone.DocumentVisit do
  @moduledoc "When a user last opened a document, see `GoogleDocsClone.Library`."

  use Ecto.Schema

  alias GoogleDocsClone.Repo

  @primary_key false
  schema "document_visits" do
    field :user_id, :id, primary_key: true
    field :document_id, :string, primary_key: true
    field :visited_at, :utc_datetime_usec
    # Taken off the list, until the next visit.
    field :hidden, :boolean, default: false
  end

  @doc "Puts these existing documents at the top of the user's list, in the given order."
  def record(user, document_ids) do
    now = DateTime.utc_now()

    visits =
      for {id, index} <- Enum.with_index(document_ids) do
        %{
          user_id: user.id,
          document_id: id,
          visited_at: DateTime.add(now, -index, :microsecond),
          hidden: false
        }
      end

    Repo.insert_all(__MODULE__, visits,
      on_conflict: {:replace, [:visited_at, :hidden]},
      conflict_target: [:user_id, :document_id]
    )

    :ok
  end

  @doc "Takes a document off the user's list."
  def hide(user, document_id) do
    Repo.insert!(
      %__MODULE__{
        user_id: user.id,
        document_id: document_id,
        visited_at: DateTime.utc_now(),
        hidden: true
      },
      on_conflict: {:replace, [:hidden]},
      conflict_target: [:user_id, :document_id]
    )

    :ok
  end
end
