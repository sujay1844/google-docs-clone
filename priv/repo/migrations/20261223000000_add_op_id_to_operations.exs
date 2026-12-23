defmodule GoogleDocsClone.Repo.Migrations.AddOpIdToOperations do
  use Ecto.Migration

  def change do
    alter table(:operations) do
      add :op_id, :string
    end

    create unique_index(:operations, [:document_id, :op_id])
  end
end
