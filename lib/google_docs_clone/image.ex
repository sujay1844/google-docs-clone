defmodule GoogleDocsClone.Image do
  @moduledoc """
  Pictures that were uploaded to a document. Their ids can't be guessed, so whoever got
  one from a document can see the picture. That keeps them working in copies.
  """

  use Ecto.Schema
  import Ecto.Query

  alias GoogleDocsClone.{Delta, Documents, Operations, Repo}

  @max_bytes 5_000_000
  # Downloads have all of a document's pictures in memory.
  @max_document_bytes 25_000_000
  # Nobody can delete documents without an owner, so those can't fill the disk.
  @max_ownerless_bytes 200_000_000
  @max_side 20_000

  @primary_key {:id, :string, autogenerate: false}
  schema "images" do
    # Where it was uploaded. It can be in other documents too.
    field :document_id, :string
    field :user_id, :id
    field :content_type, :string
    field :width, :integer
    field :height, :integer
    field :data, :binary

    timestamps(type: :utc_datetime, updated_at: false)
  end

  @doc "Stores a picture and returns the path that shows it."
  @spec create(String.t(), %{id: integer()} | nil, binary(), {integer(), integer()}) ::
          {:ok, String.t()} | {:error, String.t()}
  def create(document_id, user, data, {width, height}) do
    type = content_type(data)

    cond do
      type == nil ->
        {:error, "Only PNG, JPEG, GIF and WebP pictures work"}

      byte_size(data) > @max_bytes ->
        {:error, "A picture can be at most 5 MB"}

      width not in 1..@max_side or height not in 1..@max_side ->
        {:error, "That picture is too large"}

      stored_bytes(document_id) + byte_size(data) > @max_document_bytes ->
        {:error, "This document has no room for more pictures"}

      user == nil and ownerless_bytes() + byte_size(data) > @max_ownerless_bytes ->
        {:error, "Log in to add pictures"}

      true ->
        image =
          Repo.insert!(%__MODULE__{
            id: Base.url_encode64(:crypto.strong_rand_bytes(16), padding: false),
            document_id: document_id,
            user_id: user && user.id,
            content_type: type,
            width: width,
            height: height,
            data: data
          })

        {:ok, "/images/" <> image.id}
    end
  end

  defp stored_bytes(document_id),
    do: total_bytes(from i in __MODULE__, where: i.document_id == ^document_id)

  defp ownerless_bytes do
    total_bytes(
      from i in __MODULE__,
        join: d in Documents,
        on: d.id == i.document_id,
        where: is_nil(d.owner_id)
    )
  end

  defp total_bytes(images),
    do: Repo.one(from i in images, select: coalesce(sum(fragment("length(?)", i.data)), 0))

  def get(id), do: Repo.get(__MODULE__, id)

  @doc "The uploaded pictures in a document, by their path. Leaves out those that are too much."
  @spec in_document(Delta.delta()) :: %{String.t() => %__MODULE__{}}
  def in_document(delta) do
    ids =
      for %{"insert" => %{"image" => "/images/" <> id}} <- Delta.ops(delta), uniq: true, do: id

    sizes =
      from i in __MODULE__, where: i.id in ^ids, select: {i.id, fragment("length(?)", i.data)}

    {ids, _total} =
      for {id, size} <- Repo.all(sizes), reduce: {[], 0} do
        {ids, total} when total + size <= @max_document_bytes -> {[id | ids], total + size}
        result -> result
      end

    from(i in __MODULE__, where: i.id in ^ids)
    |> Repo.all()
    |> Map.new(&{"/images/" <> &1.id, &1})
  end

  @doc "The pictures of a document that's going to be deleted, and which other document has each."
  @spec other_documents(String.t()) :: [{String.t(), String.t() | nil}]
  def other_documents(document_id) do
    for id <- Repo.all(from i in __MODULE__, where: i.document_id == ^document_id, select: i.id),
        do: {id, other_document(id, document_id)}
  end

  @doc "Moves a picture to another document. Without one, it's deleted."
  def move(id, nil), do: Repo.delete_all(from i in __MODULE__, where: i.id == ^id)

  def move(id, document_id) do
    Repo.update_all(from(i in __MODULE__, where: i.id == ^id), set: [document_id: document_id])
  end

  # It can also be in what a document started with, or in the history since then.
  defp other_document(id, document_id) do
    path = "/images/" <> id

    in_operation =
      from o in Operations,
        where: o.document_id != ^document_id and fragment("instr(?, ?) > 0", o.delta, ^path),
        select: o.document_id

    in_base =
      from d in Documents,
        where: d.id != ^document_id and fragment("instr(?, ?) > 0", d.base, ^path),
        select: d.id

    Repo.one(limit(in_base, 1)) || Repo.one(limit(in_operation, 1))
  end

  # From what's in the file, because browsers can claim anything. No SVG, which can have scripts.
  defp content_type(<<0x89, "PNG\r\n", 0x1A, "\n", _::binary>>), do: "image/png"
  defp content_type(<<0xFF, 0xD8, 0xFF, _::binary>>), do: "image/jpeg"
  defp content_type(<<"GIF8", v, "a", _::binary>>) when v in ~c"79", do: "image/gif"
  defp content_type(<<"RIFF", _::32, "WEBP", _::binary>>), do: "image/webp"
  defp content_type(_data), do: nil
end
