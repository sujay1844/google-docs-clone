defmodule GoogleDocsClone.Repo.Migrations.AddRichTextToDocuments do
  use Ecto.Migration

  def change do
    alter table(:documents) do
      add :delta, :text
      add :base, :text
      add :base_revision, :integer, null: false, default: 0
    end
  end
end
