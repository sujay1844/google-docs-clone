defmodule GoogleDocsClone.Repo.Migrations.CreateComments do
  use Ecto.Migration

  def change do
    create table(:comment_threads) do
      add :document_id, references(:documents, on_delete: :delete_all, type: :string), null: false
      add :revision, :integer, null: false
      add :position, :integer, null: false
      add :length, :integer, null: false
      add :quote, :text, null: false
      add :resolved, :boolean, null: false, default: false

      timestamps(type: :utc_datetime)
    end

    create index(:comment_threads, [:document_id])

    create table(:comments) do
      add :thread_id, references(:comment_threads, on_delete: :delete_all), null: false
      add :user_id, references(:users, on_delete: :nilify_all)
      add :author, :string, null: false
      add :body, :text, null: false

      timestamps(type: :utc_datetime)
    end

    create index(:comments, [:thread_id])
  end
end
