defmodule Pagejam.Application do
  # See https://hexdocs.pm/elixir/Application.html
  # for more information on OTP Applications
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    children = [
      PagejamWeb.Telemetry,
      Pagejam.Repo,
      {Ecto.Migrator, repos: Application.fetch_env!(:pagejam, :ecto_repos)},
      {DNSCluster, query: Application.get_env(:pagejam, :dns_cluster_query) || :ignore},
      {Phoenix.PubSub, name: Pagejam.PubSub},
      PagejamWeb.Presence,
      {Registry, keys: :unique, name: Pagejam.DocumentRegistry},
      {DynamicSupervisor, strategy: :one_for_one, name: Pagejam.DocumentSupervisor},
      # Start to serve requests, typically the last entry
      PagejamWeb.Endpoint
    ]

    # See https://hexdocs.pm/elixir/Supervisor.html
    # for other strategies and supported options
    opts = [strategy: :one_for_one, name: Pagejam.Supervisor]
    Supervisor.start_link(children, opts)
  end

  # Tell Phoenix to update the endpoint configuration
  # whenever the application is updated.
  @impl true
  def config_change(changed, _new, removed) do
    PagejamWeb.Endpoint.config_change(changed, removed)
    :ok
  end
end
