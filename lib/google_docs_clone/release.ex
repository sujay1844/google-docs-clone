defmodule GoogleDocsClone.Release do
  @moduledoc "Tasks to run on the server, where Mix isn't available."

  alias GoogleDocsClone.{Accounts, Repo}

  def reset_password(email) do
    {:ok, result, _} = Ecto.Migrator.with_repo(Repo, fn _ -> Accounts.reset_password(email) end)

    case result do
      {:ok, password} -> IO.puts("New password for #{email}: #{password}")
      {:error, :not_found} -> IO.puts("There is no account for #{email}")
    end
  end
end
