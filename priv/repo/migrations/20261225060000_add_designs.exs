defmodule GoogleDocsClone.Repo.Migrations.AddDesigns do
  use Ecto.Migration

  def change do
    alter table(:documents) do
      add :kind, :string, null: false, default: "document"
    end

    # Comments on a design are at a place in a layer, or on the canvas without one.
    alter table(:comment_threads) do
      add :layer, :string
      add :x, :float
      add :y, :float
    end

    # What everyone can see at /p/:slug. The design can change without changing this.
    create table(:sites, primary_key: false) do
      add :document_id, references(:documents, on_delete: :delete_all, type: :string),
        primary_key: true

      add :slug, :string, null: false
      add :title, :string, null: false
      add :design, :text, null: false
      add :revision, :integer, null: false

      timestamps(type: :utc_datetime)
    end

    create unique_index(:sites, [:slug])
  end
end
