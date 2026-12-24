defmodule GoogleDocsClone.Repo.Migrations.AddAuthorToOperations do
  use Ecto.Migration

  def change do
    alter table(:operations) do
      add :user_id, references(:users, on_delete: :nilify_all)
      # Their name at the time. Empty for operations from before this column.
      add :author, :string
    end
  end
end
