defmodule GoogleDocsCloneWeb.DocumentChannel do
  use Phoenix.Channel
  require Logger

  alias GoogleDocsClone.{Comments, Design, Documents, DocumentServer, Sharing, Site}
  alias GoogleDocsClone.Comments.Comment
  alias GoogleDocsCloneWeb.{GoogleLogin, Presence}

  @max_name_length 40
  @max_title_length 200
  @max_shown_selection 200

  # Sent to everyone in a document after its owner changes who can do what.
  intercept ["access_changed"]

  @impl true
  def join("document:" <> id, %{"client_id" => client_id, "name" => name}, socket)
      when is_binary(client_id) and is_binary(name) do
    user = socket.assigns.user

    if role = Sharing.role(id, user) do
      send(self(), :after_join)
      name = if user, do: user.name, else: String.slice(name, 0, @max_name_length)
      {:ok, %{role: role}, assign(socket, client_id: client_id, name: name, role: role)}
    else
      {:error, %{reason: "no_access"}}
    end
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
  def handle_out("access_changed", _payload, socket) do
    role = socket |> document_id() |> Sharing.role(socket.assigns.user)
    push(socket, "access", %{role: role})
    if role, do: {:noreply, assign(socket, role: role)}, else: {:stop, :normal, socket}
  end

  @impl true
  def handle_in(event, payload, socket) do
    if allowed?(event, socket.assigns.role),
      do: handle_event(event, payload, socket),
      else: refuse(event, payload, socket)
  end

  defp allowed?(event, role) when event in ~w(operation title), do: Sharing.can_edit?(role)
  defp allowed?("sharing" <> _, role), do: role == "owner"

  # Everyone can see websites, so there has to be someone who's responsible for them.
  defp allowed?("site" <> _, role),
    do: role == "owner" or (Sharing.can_edit?(role) and not GoogleLogin.enabled?())

  defp allowed?("comment" <> _, role), do: Sharing.can_comment?(role)
  defp allowed?(_event, _role), do: true

  # Edits get no replies, so their errors are sent separately.
  defp refuse("operation", payload, socket) do
    push(socket, "error", %{reason: "forbidden", id: payload["id"]})
    {:noreply, socket}
  end

  defp refuse(_event, _payload, socket), do: {:reply, {:error, %{reason: "forbidden"}}, socket}

  defp handle_event(
         "operation",
         %{"delta" => delta, "revision" => base, "id" => op_id} = _payload,
         socket
       )
       when is_integer(base) and base >= 0 and is_binary(op_id) do
    doc_id = document_id(socket)

    case DocumentServer.apply_delta(doc_id, op_id, delta, base, author(socket)) do
      :ok ->
        {:noreply, socket}

      # Clients rejoin after this, and then send the edit again.
      {:error, :not_saved} ->
        {:stop, :not_saved, socket}

      {:error, reason} ->
        Logger.warning("operation rejected on #{doc_id}: #{reason}")
        push(socket, "error", %{reason: to_string(reason), id: op_id})
        {:noreply, socket}
    end
  end

  defp handle_event("operation", _payload, socket) do
    push(socket, "error", %{reason: "malformed_operation"})
    {:noreply, socket}
  end

  # Clients call this after every (re)join to fetch operations they missed.
  defp handle_event("sync", %{"revision" => revision}, socket)
       when is_integer(revision) and revision >= 0 do
    doc_id = document_id(socket)
    {:ok, %{title: title, kind: kind}} = DocumentServer.snapshot(doc_id)
    operations = DocumentServer.operations_since(doc_id, revision)
    can_edit? = Sharing.can_edit?(socket.assigns.role)
    operations = if can_edit?, do: operations, else: without_deleted_text(operations, Documents.type(kind))
    threads = doc_id |> Comments.list() |> Enum.map(&render_thread/1)
    {:reply, {:ok, %{title: title, operations: operations, threads: threads}}, socket}
  end

  defp handle_event("title", %{"title" => title}, socket) when is_binary(title) do
    :ok = DocumentServer.set_title(document_id(socket), String.slice(title, 0, @max_title_length))
    {:reply, :ok, socket}
  end

  # `revision` tells other clients which version of the document `range` refers to.
  defp handle_event("cursor", %{"revision" => revision, "range" => range}, socket)
       when is_integer(revision) do
    broadcast_from!(socket, "cursor", %{
      id: socket.assigns.client_id,
      revision: revision,
      range: cursor_range(range)
    })

    {:noreply, socket}
  end

  # Where someone is in a design, what they selected, and what a drag or a slider is
  # changing right now. That's only saved when they let go.
  defp handle_event("cursor", %{"at" => at, "selection" => selection} = payload, socket)
       when is_list(selection) do
    draft = payload["draft"]
    drafts? = Sharing.can_edit?(socket.assigns.role) and Design.valid?(draft)

    broadcast_from!(socket, "cursor", %{
      id: socket.assigns.client_id,
      at: place(at),
      selection: selection |> Enum.filter(&is_binary/1) |> Enum.take(@max_shown_selection),
      draft: if(drafts?, do: draft)
    })

    {:noreply, socket}
  end

  defp handle_event("comment:start", %{"x" => x, "y" => y, "body" => body} = payload, socket)
       when is_number(x) and is_number(y) do
    layer = payload["layer"]
    place = %{layer: if(Design.Layer.valid_id?(layer), do: layer), x: x, y: y}

    socket
    |> document_id()
    |> Comments.start(place, comment(socket, body))
    |> reply_thread(socket)
  end

  defp handle_event("comment:start", %{"body" => body} = payload, socket) do
    %{"revision" => revision, "index" => index, "length" => length} = payload
    place = %{revision: revision, position: index, length: length}

    socket
    |> document_id()
    |> Comments.start(place, comment(socket, body))
    |> reply_thread(socket)
  end

  defp handle_event("comment:reply", %{"thread" => id, "body" => body}, socket) do
    change_thread(socket, id, fn _ -> true end, &Comments.reply(&1, comment(socket, body)))
  end

  defp handle_event("comment:resolve", %{"thread" => id, "resolved" => resolved}, socket)
       when is_boolean(resolved) do
    allowed? = fn %{comments: [first | _]} ->
      Sharing.can_edit?(socket.assigns.role) or own?(first, socket)
    end

    change_thread(socket, id, allowed?, &Comments.set_resolved(&1, resolved))
  end

  defp handle_event("comment:delete", %{"thread" => id, "comment" => comment_id}, socket) do
    find = fn thread -> Enum.find(thread.comments, &(&1.id == comment_id)) end
    allowed? = fn thread -> thread |> find.() |> can_delete?(socket) end
    change_thread(socket, id, allowed?, &Comments.delete(&1, find.(&1)))
  end

  defp handle_event("sharing", _payload, socket) do
    {:reply, {:ok, socket |> document_id() |> Sharing.settings()}, socket}
  end

  defp handle_event("sharing:link", %{"role" => role}, socket) do
    socket |> document_id() |> Sharing.set_link_role(role) |> reply_sharing(socket)
  end

  defp handle_event("sharing:member", %{"email" => email, "role" => role}, socket)
       when is_binary(email) do
    socket |> document_id() |> Sharing.set_member(email, role) |> reply_sharing(socket)
  end

  defp handle_event("site", _payload, socket),
    do: {:reply, {:ok, socket |> document_id() |> Site.get() |> render_site()}, socket}

  defp handle_event("site:publish", _payload, socket) do
    case socket |> document_id() |> Site.publish() do
      {:ok, site} -> {:reply, {:ok, render_site(site)}, socket}
      {:error, message} -> {:reply, {:error, %{reason: message}}, socket}
    end
  end

  defp handle_event("site:unpublish", _payload, socket) do
    socket |> document_id() |> Site.unpublish()
    {:reply, {:ok, render_site(nil)}, socket}
  end

  defp render_site(nil), do: %{path: nil}

  defp render_site(site),
    do: %{path: "/p/" <> site.slug, revision: site.revision, at: site.updated_at}

  # The history is only for people who can edit. Others get all changes as one, which
  # doesn't have text that was deleted since. Clients still expect every revision.
  defp without_deleted_text([], _type), do: []

  defp without_deleted_text(operations, type) do
    change = operations |> Enum.map(& &1.delta) |> type.compose_all()
    {earlier, [last]} = Enum.split(operations, -1)
    Enum.map(earlier, &%{&1 | delta: type.nothing()}) ++ [%{last | delta: change}]
  end

  defp reply_sharing({:error, message}, socket),
    do: {:reply, {:error, %{reason: message}}, socket}

  defp reply_sharing(:ok, socket) do
    broadcast!(socket, "access_changed", %{})
    {:reply, {:ok, socket |> document_id() |> Sharing.settings()}, socket}
  end

  defp change_thread(socket, id, allowed?, change) do
    thread = socket |> document_id() |> Comments.get(id)

    cond do
      thread == nil -> reply_thread({:error, "This comment was deleted"}, socket)
      not allowed?.(thread) -> reply_thread({:error, "You can't do that"}, socket)
      true -> thread |> change.() |> reply_thread(socket, id)
    end
  end

  defp reply_thread(result, socket, id \\ nil)

  defp reply_thread({:error, message}, socket, _id),
    do: {:reply, {:error, %{reason: message}}, socket}

  defp reply_thread({:ok, thread}, socket, id) do
    if thread,
      do: broadcast!(socket, "thread", render_thread(thread)),
      else: broadcast!(socket, "thread_deleted", %{id: id})

    {:reply, {:ok, %{id: if(thread, do: thread.id, else: id)}}, socket}
  end

  defp render_thread(thread) do
    comments =
      for comment <- thread.comments do
        comment
        |> Map.take([:id, :user_id, :author, :body])
        |> Map.put(:at, comment.inserted_at)
      end

    thread
    |> Map.take([:id, :revision, :length, :quote, :resolved, :layer, :x, :y])
    |> Map.merge(%{index: thread.position, comments: comments})
  end

  defp author(%{assigns: %{user: user, name: name}}),
    do: %{user_id: user && user.id, name: name}

  defp comment(socket, body) when is_binary(body) do
    %{user_id: user_id, name: name} = author(socket)
    %Comment{user_id: user_id, author: name, body: body}
  end

  defp own?(comment, %{assigns: %{user: user}}), do: user != nil and comment.user_id == user.id

  defp can_delete?(nil, _socket), do: false

  # Nobody can prove that they wrote a comment without an account.
  defp can_delete?(comment, %{assigns: %{role: role}} = socket) do
    role == "owner" or own?(comment, socket) or
      (comment.user_id == nil and Sharing.can_edit?(role))
  end

  # The lowest color number nobody else in the document has.
  defp free_color(socket) do
    used = for {_, %{metas: metas}} <- Presence.list(socket), %{color: color} <- metas, do: color
    0 |> Stream.iterate(&(&1 + 1)) |> Enum.find(&(&1 not in used))
  end

  defp document_id(%{topic: "document:" <> id}), do: id

  defp place([x, y]) when is_number(x) and is_number(y), do: [x, y]
  defp place(_), do: nil

  defp cursor_range(nil), do: nil

  defp cursor_range(%{"index" => index, "length" => length})
       when is_integer(index) and is_integer(length),
       do: %{index: index, length: length}
end
