defmodule GoogleDocsClone.DocumentServer do
  @moduledoc """
  One GenServer per document, which can be a design too. The changes to both work the
  same way, see `Documents.type/1`. Serializes the read-modify-write cycle for
  applying deltas: load current state, transform the incoming delta against
  any operations newer than the client's base revision, persist the result,
  bump the revision, broadcast the transformed delta to everyone on the document.
  """

  use GenServer, restart: :transient
  require Logger
  import Ecto.Query

  alias GoogleDocsClone.{Repo, Documents, Operations, Delta, Design, Markdown}
  alias GoogleDocsCloneWeb.Endpoint

  @registry GoogleDocsClone.DocumentRegistry
  @supervisor GoogleDocsClone.DocumentSupervisor
  # Stop the server after this many ms of inactivity to keep memory bounded.
  @idle_timeout :timer.minutes(10)
  @max_bytes 5_000_000

  @type author :: %{optional(:user_id) => integer() | nil, optional(:name) => String.t()}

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
  @spec apply_delta(String.t(), String.t(), term(), non_neg_integer(), author()) ::
          :ok | {:error, atom()}
  def apply_delta(id, op_id, delta, base_revision, author \\ %{})
      when is_binary(id) and is_integer(base_revision) and base_revision >= 0 do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), {:apply_delta, op_id, delta, base_revision, author})
    end
  end

  @doc "Makes a document what it was at `revision`. That's an edit too, so it can be undone."
  @spec restore(String.t(), non_neg_integer(), author()) :: :ok | {:error, atom()}
  def restore(id, revision, author) do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), {:restore, revision, author})
    end
  end

  @doc "How a document came to be: what it started as, and every operation since then."
  @spec history(String.t()) :: %{base: Delta.delta() | Design.design(), operations: [struct()]}
  def history(id) do
    # Makes sure that documents from before rich text have been converted.
    {:ok, _} = snapshot(id)
    load_history(id)
  end

  defp load_history(id) do
    document = Repo.get!(Documents, id)

    %{
      base: Jason.decode!(document.base),
      operations: operations_after(id, document.base_revision)
    }
  end

  @doc "Operations applied after `revision`, oldest first, in the broadcast format."
  @spec operations_since(String.t(), non_neg_integer()) :: [map()]
  def operations_since(id, revision) do
    id
    |> operations_after(revision)
    |> Enum.map(&%{delta: &1.delta, revision: &1.revision, id: &1.op_id})
  end

  defp operations_after(id, revision) do
    from(o in Operations,
      where: o.document_id == ^id and o.revision > ^revision,
      order_by: [asc: o.revision]
    )
    |> Repo.all()
    |> Enum.map(&%{&1 | delta: Jason.decode!(&1.delta)})
  end

  @doc "Rename a document and broadcast the new title. The last write wins."
  @spec set_title(String.t(), String.t()) :: :ok
  def set_title(id, title) do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), {:set_title, title})
    end
  end

  @spec snapshot(String.t()) ::
          {:ok,
           %{
             kind: String.t(),
             title: String.t(),
             delta: Delta.delta() | Design.design(),
             revision: non_neg_integer()
           }}
          | {:error, :not_found}
  def snapshot(id) do
    with {:ok, _pid} <- ensure_started(id) do
      GenServer.call(via(id), :snapshot)
    end
  end

  @doc "Stops the server of a document that's about to be deleted."
  def stop(id) do
    for {pid, _} <- Registry.lookup(@registry, id),
        do: DynamicSupervisor.terminate_child(@supervisor, pid)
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
    if doc = Repo.get(Documents, id) do
      doc = upgrade(doc)
      state = Map.take(doc, [:id, :kind, :title, :revision])
      {:ok, Map.put(state, :delta, Jason.decode!(doc.delta)), @idle_timeout}
    else
      {:stop, :not_found}
    end
  end

  @impl true
  def handle_call({:apply_delta, op_id, delta, base_revision, author}, _from, state) do
    cond do
      base_revision > state.revision ->
        {:reply, {:error, :base_revision_in_future}, state, @idle_timeout}

      not type(state).valid?(delta) ->
        {:reply, {:error, :invalid_delta}, state, @idle_timeout}

      Repo.get_by(Operations, document_id: state.id, op_id: op_id) ->
        {:reply, :ok, state, @idle_timeout}

      true ->
        commit(op_id, transform_against_newer(delta, state, base_revision), author, state)
    end
  end

  def handle_call({:restore, revision, author}, _from, state) do
    type = type(state)
    %{base: base, operations: operations} = load_history(state.id)
    {before, later} = Enum.split_while(operations, &(&1.revision <= revision))
    {:ok, target} = type.apply(base, compose(before, type))
    change = later |> compose(type) |> type.invert(target)

    if change == type.nothing(),
      do: {:reply, :ok, state, @idle_timeout},
      else: commit("restore-#{revision}-#{state.revision}", change, author, state)
  end

  def handle_call({:set_title, title}, _from, state) do
    update_document(state.id, title: title)
    Endpoint.broadcast("document:" <> state.id, "title", %{title: title})
    {:reply, :ok, %{state | title: title}, @idle_timeout}
  end

  def handle_call(:snapshot, _from, state) do
    {:reply, {:ok, Map.take(state, [:kind, :title, :delta, :revision])}, state, @idle_timeout}
  end

  @impl true
  def handle_info(:timeout, state), do: {:stop, :normal, state}
  def handle_info(_msg, state), do: {:noreply, state, @idle_timeout}

  ## helpers

  defp type(%{kind: kind}), do: Documents.type(kind)

  defp compose(operations, type), do: operations |> Enum.map(& &1.delta) |> type.compose_all()

  defp commit(op_id, transformed, author, state) do
    with {:ok, new_delta} <- type(state).apply(state.delta, transformed),
         :ok <- check_size(new_delta, state.delta),
         new_revision = state.revision + 1,
         :ok <- save(state, new_delta, new_revision, transformed, op_id, author) do
      # Includes the sender, which recognizes its own `id` and treats it as an ack.
      Endpoint.broadcast("document:" <> state.id, "operation", %{
        delta: transformed,
        revision: new_revision,
        id: op_id
      })

      {:reply, :ok, %{state | delta: new_delta, revision: new_revision}, @idle_timeout}
    else
      :error -> {:reply, {:error, :apply_failed}, state, @idle_timeout}
      {:error, _} = error -> {:reply, error, state, @idle_timeout}
    end
  end

  # Every edit saves the whole document. One that's too large already can still shrink.
  defp check_size(new_delta, old_delta) do
    size = encoded_size(new_delta)

    if size > @max_bytes and size > encoded_size(old_delta),
      do: {:error, :document_too_large},
      else: :ok
  end

  defp encoded_size(delta), do: delta |> Jason.encode_to_iodata!() |> IO.iodata_length()

  # The database can be busy, or the disk full. That says nothing about the edit.
  defp save(document, delta, revision, change, op_id, author) do
    save!(document, delta, revision, change, op_id, author)
    :ok
  rescue
    error ->
      Logger.error("Failed to save #{document.id}: #{Exception.message(error)}")
      {:error, :not_saved}
  end

  defp save!(%{id: id, kind: kind}, delta, revision, change, op_id, author, more \\ []) do
    {:ok, _} =
      Repo.transaction(fn ->
        update_document(
          id,
          [
            delta: Jason.encode!(delta),
            content: Documents.type(kind).text(delta),
            preview: Documents.preview(kind, delta),
            revision: revision
          ] ++ more
        )

        Operations.changeset(%Operations{}, %{
          document_id: id,
          revision: revision,
          delta: Jason.encode!(change),
          op_id: op_id,
          user_id: author[:user_id],
          author: author[:name]
        })
        |> Repo.insert!()
      end)
  end

  defp update_document(id, changes) do
    from(d in Documents, where: d.id == ^id)
    |> Repo.update_all(set: [updated_at: DateTime.utc_now(:second)] ++ changes)
  end

  # Documents used to be Markdown. Converting them is an edit like any other, so the
  # original text is where their history starts.
  defp upgrade(%{delta: nil} = doc) do
    original = Markdown.plain(doc.content || "")
    delta = Markdown.to_delta(doc.content || "")
    change = Delta.replace(original, delta)
    base = [base: Jason.encode!(original), base_revision: doc.revision || 0]
    save!(doc, delta, base[:base_revision] + 1, change, "upgrade", %{}, base)
    Repo.get!(Documents, doc.id)
  end

  defp upgrade(doc), do: doc

  defp transform_against_newer(delta, state, base_revision) do
    state.id
    |> operations_since(base_revision)
    |> Enum.reduce(delta, fn %{delta: old}, acc -> type(state).transform(old, acc, true) end)
  end
end
