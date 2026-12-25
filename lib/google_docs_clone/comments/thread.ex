defmodule GoogleDocsClone.Comments.Thread do
  @moduledoc "Comments about a piece of a document."

  use Ecto.Schema

  schema "comment_threads" do
    field :document_id, :string
    # Where the text was at `revision`. The length is zero once all of it was deleted.
    field :revision, :integer
    field :position, :integer
    field :length, :integer
    # On a design it's at a place instead: how far into a layer, where 1 is its full width
    # or height. Without a layer, it's a place on the canvas.
    field :layer, :string
    field :x, :float
    field :y, :float
    # What the text said when the thread was started.
    field :quote, :string
    field :resolved, :boolean, default: false
    has_many :comments, GoogleDocsClone.Comments.Comment, preload_order: [:id]

    timestamps(type: :utc_datetime)
  end
end
