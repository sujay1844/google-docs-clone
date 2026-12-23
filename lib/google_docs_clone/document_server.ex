defmodule GoogleDocsClone.DocumentServer do
  @moduledoc """
  One GenServer per document. Serializes the read-modify-write cycle for
  applying deltas: load current state, transform the incoming delta against
  any operations newer than the client's base revision, persist the result,
  bump the revision, broadcast the transformed delta to everyone on the document.
  """

  use GenServer, restart: :transient
  require Logger
  import Ecto.Query

  alias GoogleDocsClone.{Repo, Documents, Operations, Delta}
  alias GoogleDocsCloneWeb.{DefaultDocumentContent, Endpoint}

  @registry GoogleDocsClone.DocumentRegistry
  @supervisor GoogleDocsClone.DocumentSupervisor
  # Stop the server after this many ms of inactivity to keep memory bounded.
  @idle_timeout :timer.minutes(10)

  ## public API

  def start_link(id) when is_binary(id) do
    GenServer.start_link(__MODULE__, id, name: via(id))
  end

  def child_spec(id) do
    %{
      id: {__MODULE__, id},
      start: {__MODULE__, :start_link, [id]},
      restart: :transient,
      type: :worker
    }
  end

  @doc """
  Apply a client's delta and broadcast it. Clients resend unconfirmed operations
  after reconnecting, so an `op_id` that was already applied is ignored.
  """
  @spec apply_delta(String.t(), String.t(), term(), non_neg_integer()) :: :ok | {:error, atom()}
  def apply_delta(id, op_id, delta, base_revision)
      when is_binary(id) and is_integer(base_revision) and base_revision >= 0 do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), {:apply_delta, op_id, delta, base_revision})
    end
  end

  @doc "Operations applied after `revision`, oldest first, in the broadcast format."
  @spec operations_since(String.t(), non_neg_integer()) :: [map()]
  def operations_since(id, revision) do
    from(o in Operations,
      where: o.document_id == ^id and o.revision > ^revision,
      order_by: [asc: o.revision]
    )
    |> Repo.all()
    |> Enum.map(&%{delta: Jason.decode!(&1.delta), revision: &1.revision, id: &1.op_id})
  end

  @doc "Rename a document and broadcast the new title. The last write wins."
  @spec set_title(String.t(), String.t()) :: :ok
  def set_title(id, title) do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), {:set_title, title})
    end
  end

  @spec snapshot(String.t()) ::
          {:ok, %{title: String.t(), content: String.t(), revision: non_neg_integer()}}
  def snapshot(id) do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), :snapshot)
    end
  end

  defp via(id), do: {:via, Registry, {@registry, id}}

  defp ensure_started(id) do
    case DynamicSupervisor.start_child(@supervisor, {__MODULE__, id}) do
      {:ok, pid} -> {:ok, pid}
      {:error, {:already_started, pid}} -> {:ok, pid}
      {:error, _} = err -> err
    end
  end

  ## callbacks

  @impl true
  def init(id) do
    doc = load_or_create(id)
    state = %{id: id, title: doc.title, content: doc.content, revision: doc.revision || 0}
    {:ok, state, @idle_timeout}
  end

  @impl true
  def handle_call({:apply_delta, op_id, delta, base_revision}, _from, state) do
    cond do
      base_revision > state.revision ->
        {:reply, {:error, :base_revision_in_future}, state, @idle_timeout}

      not Delta.valid?(delta) ->
        {:reply, {:error, :invalid_delta}, state, @idle_timeout}

      Repo.get_by(Operations, document_id: state.id, op_id: op_id) ->
        {:reply, :ok, state, @idle_timeout}

      true ->
        commit(op_id, transform_against_newer(delta, state.id, base_revision), state)
    end
  end

  def handle_call({:set_title, title}, _from, state) do
    update_document(state.id, title: title)
    Endpoint.broadcast("document:" <> state.id, "title", %{title: title})
    {:reply, :ok, %{state | title: title}, @idle_timeout}
  end

  def handle_call(:snapshot, _from, state) do
    {:reply, {:ok, Map.take(state, [:title, :content, :revision])}, state, @idle_timeout}
  end

  @impl true
  def handle_info(:timeout, state), do: {:stop, :normal, state}
  def handle_info(_msg, state), do: {:noreply, state, @idle_timeout}

  ## helpers

  defp commit(op_id, transformed, state) do
    try do
      new_content = Delta.apply(state.content, transformed)
      new_revision = state.revision + 1

      Repo.transaction(fn ->
        update_document(state.id, content: new_content, revision: new_revision)

        Operations.changeset(%Operations{}, %{
          document_id: state.id,
          revision: new_revision,
          delta: Jason.encode!(transformed),
          op_id: op_id
        })
        |> Repo.insert!()
      end)

      # Includes the sender, which recognizes its own `id` and treats it as an ack.
      Endpoint.broadcast("document:" <> state.id, "operation", %{
        delta: transformed,
        revision: new_revision,
        id: op_id
      })

      {:reply, :ok, %{state | content: new_content, revision: new_revision}, @idle_timeout}
    rescue
      e ->
        Logger.error("Failed to apply delta on #{state.id}: #{Exception.message(e)}")
        {:reply, {:error, :apply_failed}, state, @idle_timeout}
    end
  end

  defp update_document(id, changes) do
    from(d in Documents, where: d.id == ^id)
    |> Repo.update_all(set: [updated_at: DateTime.utc_now(:second)] ++ changes)
  end

  defp load_or_create(id) do
    case Repo.get(Documents, id) do
      nil ->
        %Documents{
          id: id,
          content: DefaultDocumentContent.content(),
          revision: 0
        }
        |> Repo.insert!()

      doc ->
        doc
    end
  end

  defp transform_against_newer(delta, id, base_revision) do
    id
    |> operations_since(base_revision)
    |> Enum.reduce(delta, fn %{delta: old}, acc -> Delta.transform(old, acc, true) end)
  end
end
