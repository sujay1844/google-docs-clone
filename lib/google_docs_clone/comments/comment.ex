defmodule GoogleDocsClone.Comments.Comment do
  use Ecto.Schema

  schema "comments" do
    belongs_to :thread, GoogleDocsClone.Comments.Thread
    # Empty when the author wasn't logged in.
    field :user_id, :id
    field :author, :string
    field :body, :string

    timestamps(type: :utc_datetime)
  end
end
