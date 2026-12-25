defmodule GoogleDocsClone.Repo.Migrations.CreateImages do
  use Ecto.Migration

  def change do
    create table(:images, primary_key: false) do
      add :id, :string, primary_key: true
      add :document_id, references(:documents, on_delete: :nilify_all, type: :string)
      add :user_id, references(:users, on_delete: :nilify_all)
      add :content_type, :string, null: false
      add :width, :integer, null: false
      add :height, :integer, null: false
      add :data, :binary, null: false

      timestamps(type: :utc_datetime, updated_at: false)
    end

    create index(:images, [:document_id])
  end
end
