defmodule GoogleDocsCloneWeb.ConnCase do
  @moduledoc """
  This module defines the test case to be used by
  tests that require setting up a connection.

  Such tests rely on `Phoenix.ConnTest` and also
  import other functionality to make it easier
  to build common data structures and query the data layer.

  Finally, if the test case interacts with the database,
  we enable the SQL sandbox, so changes done to the database
  are reverted at the end of every test. If you are using
  PostgreSQL, you can even run database tests asynchronously
  by setting `use GoogleDocsCloneWeb.ConnCase, async: true`, although
  this option is not recommended for other databases.
  """

  use ExUnit.CaseTemplate

  using do
    quote do
      # The default endpoint for testing
      @endpoint GoogleDocsCloneWeb.Endpoint

      use GoogleDocsCloneWeb, :verified_routes

      # Import conveniences for testing with connections
      import Plug.Conn
      import Phoenix.ConnTest
      import GoogleDocsCloneWeb.ConnCase
    end
  end

  setup tags do
    GoogleDocsClone.DataCase.setup_sandbox(tags)
    {:ok, conn: Phoenix.ConnTest.build_conn()}
  end

  def user_fixture(attrs \\ %{}) do
    {:ok, user} =
      attrs
      |> Enum.into(%{
        "name" => "Ann",
        "email" => "ann#{System.unique_integer([:positive])}@example.com",
        "password" => "correct horse battery"
      })
      |> GoogleDocsClone.Accounts.register_user()

    user
  end
end
