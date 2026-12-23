defmodule GoogleDocsCloneWeb.DocumentChannel do
  use Phoenix.Channel
  require Logger

  alias GoogleDocsClone.DocumentServer
  alias GoogleDocsCloneWeb.Presence

  @max_name_length 40
  @max_title_length 200

  @impl true
  def join("document:" <> _id, %{"client_id" => client_id, "name" => name}, socket)
      when is_binary(client_id) and is_binary(name) do
    send(self(), :after_join)
    user = socket.assigns[:user]
    name = if user, do: user.name, else: String.slice(name, 0, @max_name_length)
    {:ok, assign(socket, client_id: client_id, name: name)}
  end

  def join(_topic, _params, _socket), do: {:error, %{reason: "client_id_and_name_required"}}

  @impl true
  def handle_info(:after_join, socket) do
    {:ok, _} =
      Presence.track(socket, socket.assigns.client_id, %{
        name: socket.assigns.name,
        color: free_color(socket)
      })

    push(socket, "presence_state", Presence.list(socket))
    {:noreply, socket}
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
    {:ok, %{title: title}} = DocumentServer.snapshot(doc_id)
    operations = DocumentServer.operations_since(doc_id, revision)
    {:reply, {:ok, %{title: title, operations: operations}}, socket}
  end

  def handle_in("title", %{"title" => title}, socket) when is_binary(title) do
    "document:" <> doc_id = socket.topic
    :ok = DocumentServer.set_title(doc_id, String.slice(title, 0, @max_title_length))
    {:reply, :ok, socket}
  end

  # `revision` tells other clients which version of the document `range` refers to.
  def handle_in("cursor", %{"revision" => revision, "range" => range}, socket)
      when is_integer(revision) do
    broadcast_from!(socket, "cursor", %{
      id: socket.assigns.client_id,
      revision: revision,
      range: cursor_range(range)
    })

    {:noreply, socket}
  end

  # The lowest color number nobody else in the document has.
  defp free_color(socket) do
    used = for {_, %{metas: metas}} <- Presence.list(socket), %{color: color} <- metas, do: color
    0 |> Stream.iterate(&(&1 + 1)) |> Enum.find(&(&1 not in used))
  end

  defp cursor_range(nil), do: nil

  defp cursor_range(%{"index" => index, "length" => length})
       when is_integer(index) and is_integer(length),
       do: %{index: index, length: length}
end
