defmodule GoogleDocsClone.Image do
  @moduledoc """
  Pictures that were uploaded to a document. Their ids can't be guessed, so whoever got
  one from a document can see the picture. That keeps them working in copies.
  """

  use Ecto.Schema
  import Ecto.Query

  alias GoogleDocsClone.{Delta, Documents, Repo}

  @max_bytes 5_000_000
  # Downloads have all of a document's pictures in memory.
  @max_document_bytes 50_000_000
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

  defp stored_bytes(document_id) do
    images = from i in __MODULE__, where: i.document_id == ^document_id
    Repo.one(from i in images, select: coalesce(sum(fragment("length(?)", i.data)), 0))
  end

  def get(id), do: Repo.get(__MODULE__, id)

  @doc "The uploaded pictures in a document, by their path."
  @spec in_document(Delta.delta()) :: %{String.t() => %__MODULE__{}}
  def in_document(delta) do
    ids =
      for %{"insert" => %{"image" => "/images/" <> id}} <- Delta.ops(delta), uniq: true, do: id

    from(i in __MODULE__, where: i.id in ^ids)
    |> Repo.all()
    |> Map.new(&{"/images/" <> &1.id, &1})
  end

  @doc "Deletes the pictures of a document. One that's in another document moves there."
  def delete_with_document(document_id) do
    for id <- Repo.all(from i in __MODULE__, where: i.document_id == ^document_id, select: i.id) do
      image = from i in __MODULE__, where: i.id == ^id

      if other = other_document(id, document_id),
        do: Repo.update_all(image, set: [document_id: other]),
        else: Repo.delete_all(image)
    end
  end

  # A copy has its pictures in `base`, also after they were removed from it.
  defp other_document(id, document_id) do
    path = "%/images/" <> String.replace(id, "_", "\\_") <> "%"

    Repo.one(
      from d in Documents,
        where: d.id != ^document_id,
        where:
          fragment("? LIKE ? ESCAPE '\\'", d.delta, ^path) or
            fragment("? LIKE ? ESCAPE '\\'", d.base, ^path),
        limit: 1,
        select: d.id
    )
  end

  # From what's in the file, because browsers can claim anything. No SVG, which can have scripts.
  defp content_type(<<0x89, "PNG\r\n", 0x1A, "\n", _::binary>>), do: "image/png"
  defp content_type(<<0xFF, 0xD8, 0xFF, _::binary>>), do: "image/jpeg"
  defp content_type(<<"GIF8", v, "a", _::binary>>) when v in ~c"79", do: "image/gif"
  defp content_type(<<"RIFF", _::32, "WEBP", _::binary>>), do: "image/webp"
  defp content_type(_data), do: nil
end
