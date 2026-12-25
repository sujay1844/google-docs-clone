defmodule Pagejam.Repo do
  use Ecto.Repo,
    otp_app: :pagejam,
    adapter: Ecto.Adapters.SQLite3
end
