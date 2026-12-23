defmodule GoogleDocsCloneWeb.DocumentChannel do
  use Phoenix.Channel
  require Logger

  alias GoogleDocsClone.DocumentServer

  @impl true
  def join("document:" <> _id, _params, socket) do
    {:ok, socket}
  end

  @impl true
  def handle_in(
        "operation",
        %{"delta" => delta, "revision" => base, "id" => op_id} = _payload,
        socket
      )
      when is_integer(base) and base >= 0 and is_binary(op_id) do
    "document:" <> doc_id = socket.topic

    case DocumentServer.apply_delta(doc_id, op_id, delta, base) do
      :ok ->
        {:noreply, socket}

      {:error, reason} ->
        Logger.warning("operation rejected on #{doc_id}: #{reason}")
        push(socket, "error", %{reason: to_string(reason), id: op_id})
        {:noreply, socket}
    end
  end

  def handle_in("operation", _payload, socket) do
    push(socket, "error", %{reason: "malformed_operation"})
    {:noreply, socket}
  end

  # Clients call this after every (re)join to fetch operations they missed.
  def handle_in("sync", %{"revision" => revision}, socket)
      when is_integer(revision) and revision >= 0 do
    "document:" <> doc_id = socket.topic
    {:reply, {:ok, %{operations: DocumentServer.operations_since(doc_id, revision)}}, socket}
  end
end
