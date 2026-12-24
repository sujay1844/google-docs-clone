defmodule GoogleDocsClone.Repo.Migrations.AddTrashAndPreviews do
  use Ecto.Migration

  def change do
    alter table(:documents) do
      # Filled in when a document is saved. Until then its text is shown instead.
      add :preview, :text
      add :trashed_at, :utc_datetime
    end

    alter table(:document_visits) do
      add :hidden, :boolean, null: false, default: false
    end
  end
end
