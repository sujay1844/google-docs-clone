defmodule GoogleDocsClone.Repo.Migrations.AddSharingToDocuments do
  use Ecto.Migration

  def change do
    alter table(:documents) do
      add :owner_id, references(:users, on_delete: :nilify_all)
      add :link_role, :string
    end

    # Until now, everyone who knew a document's address could edit it.
    execute "UPDATE documents SET link_role = 'editor'", ""

    create index(:documents, [:owner_id])

    create table(:document_members, primary_key: false) do
      add :document_id, references(:documents, on_delete: :delete_all, type: :string),
        primary_key: true

      add :email, :string, primary_key: true
      add :role, :string, null: false

      timestamps(type: :utc_datetime)
    end

    create index(:document_members, [:email])
  end
end
