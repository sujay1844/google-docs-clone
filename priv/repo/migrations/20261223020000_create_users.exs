defmodule GoogleDocsClone.Repo.Migrations.CreateUsers do
  use Ecto.Migration

  def change do
    create table(:users) do
      add :email, :string, null: false, collation: "NOCASE"
      add :name, :string, null: false
      add :hashed_password, :string, null: false

      timestamps(type: :utc_datetime)
    end

    create unique_index(:users, [:email])

    create table(:users_tokens) do
      add :user_id, references(:users, on_delete: :delete_all), null: false
      add :token, :binary, null: false

      timestamps(type: :utc_datetime, updated_at: false)
    end

    create index(:users_tokens, [:user_id])
    create unique_index(:users_tokens, [:token])

    create table(:document_visits, primary_key: false) do
      add :user_id, references(:users, on_delete: :delete_all), primary_key: true

      add :document_id, references(:documents, on_delete: :delete_all, type: :string),
        primary_key: true

      add :visited_at, :utc_datetime_usec, null: false
    end
  end
end
