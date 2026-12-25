defmodule GoogleDocsClone.Comments do
  @moduledoc """
  Comments stay with their text while the document changes. Threads know where their
  text was at some revision, and are moved along with later edits when they're loaded.
  """

  import Ecto.Query

  alias GoogleDocsClone.{Delta, DocumentServer, Repo}
  alias GoogleDocsClone.Comments.{Comment, Thread}

  @max_body_length 5000
  @max_quote_length 300

  @doc "All threads of a document, where they are now."
  def list(document_id) do
    from(t in Thread, where: t.document_id == ^document_id, order_by: t.id, preload: :comments)
    |> Repo.all()
    |> move_to_latest(document_id)
  end

  @doc "A thread of this document where it is now, or nil."
  def get(document_id, thread_id) do
    from(t in Thread, where: t.id == ^thread_id and t.document_id == ^document_id)
    |> preload(:comments)
    |> Repo.all()
    |> move_to_latest(document_id)
    |> List.first()
  end

  @doc "Starts a thread at a place in a design, or about the text at `position` as of `revision`."
  def start(document_id, %{x: x, y: y, layer: layer_id}, comment) do
    {:ok, %{delta: design, revision: revision}} = DocumentServer.snapshot(document_id)

    with {:ok, comment} <- validate(comment) do
      {:ok,
       Repo.insert!(%Thread{
         document_id: document_id,
         revision: revision,
         position: 0,
         length: 1,
         layer: layer_id,
         x: x / 1,
         y: y / 1,
         quote: layer_id && layer_name(design[layer_id]),
         comments: [comment]
       })}
    end
  end

  def start(document_id, %{revision: revision, position: position, length: length}, comment) do
    {:ok, %{delta: document, revision: latest}} = DocumentServer.snapshot(document_id)
    thread = %Thread{document_id: document_id, revision: revision, position: position}

    with {:ok, comment} <- validate(comment),
         true <- revision <= latest and position >= 0 and length > 0,
         [%{length: length} = thread] when length > 0 <-
           move([%{thread | length: length}], document_id),
         true <- thread.position + length <= Delta.length(document) do
      quote =
        document |> Delta.text(thread.position, length) |> String.slice(0, @max_quote_length)

      {:ok, Repo.insert!(%{thread | quote: quote, comments: [comment]})}
    else
      {:error, _} = error -> error
      _ -> {:error, "The text you want to comment on is gone"}
    end
  end

  def reply(thread, comment) do
    with {:ok, comment} <- validate(comment) do
      Repo.insert!(%{comment | thread_id: thread.id})
      # A reply means that there's more to discuss.
      set_resolved(thread, false)
    end
  end

  def set_resolved(thread, resolved) do
    Repo.update_all(from(t in Thread, where: t.id == ^thread.id), set: [resolved: resolved])
    {:ok, get(thread.document_id, thread.id)}
  end

  @doc "Deletes a comment. Without its first comment, a thread goes away too."
  def delete(%{comments: [%{id: id} | _]} = thread, %{id: id}) do
    Repo.delete!(thread)
    {:ok, nil}
  end

  def delete(thread, comment) do
    Repo.delete!(comment)
    {:ok, get(thread.document_id, thread.id)}
  end

  defp validate(%Comment{body: body} = comment) do
    body = String.trim(body)

    cond do
      body == "" -> {:error, "Write something first"}
      String.length(body) > @max_body_length -> {:error, "This comment is too long"}
      true -> {:ok, %{comment | body: body}}
    end
  end

  # Saves the result, so that next time there are fewer edits to go through.
  defp move_to_latest(threads, document_id) do
    moved = move(threads, document_id)

    for {before, thread} <- Enum.zip(threads, moved), before.revision != thread.revision do
      Repo.update_all(from(t in Thread, where: t.id == ^thread.id),
        set: [revision: thread.revision, position: thread.position, length: thread.length]
      )
    end

    moved
  end

  defp move([], _document_id), do: []

  defp move(threads, document_id) do
    oldest = threads |> Enum.map(& &1.revision) |> Enum.min()
    operations = DocumentServer.operations_since(document_id, oldest)

    for thread <- threads do
      operations
      |> Enum.filter(&(&1.revision > thread.revision))
      |> Enum.reduce(thread, &move_along/2)
    end
  end

  defp layer_name(layer) do
    name = layer["name"] || layer["text"] || ""
    name |> String.trim() |> String.slice(0, @max_quote_length)
  end

  # Places in a design move along with their layer.
  defp move_along(%{revision: revision}, %{x: x} = thread) when x != nil,
    do: %{thread | revision: revision}

  # Text typed right before or after the thread's text isn't part of it.
  defp move_along(%{delta: delta, revision: revision}, thread) do
    position = Delta.transform_position(delta, thread.position, false)
    stop = Delta.transform_position(delta, thread.position + thread.length, true)
    %{thread | revision: revision, position: position, length: max(stop - position, 0)}
  end
end
