defmodule GoogleDocsClone.Repo.Migrations.AddTitleToDocuments do
  use Ecto.Migration

  def change do
    alter table(:documents) do
      add :title, :string, null: false, default: ""
    end
  end
end
