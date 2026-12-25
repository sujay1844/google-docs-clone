# This file is responsible for configuring your application
# and its dependencies with the aid of the Config module.
#
# This configuration file is loaded before any dependency and
# is restricted to this project.

# General application configuration
import Config

config :google_docs_clone,
  ecto_repos: [GoogleDocsClone.Repo],
  generators: [timestamp_type: :utc_datetime]

# Configures the endpoint
config :google_docs_clone, GoogleDocsCloneWeb.Endpoint,
  url: [host: "localhost"],
  adapter: Bandit.PhoenixAdapter,
  render_errors: [
    formats: [html: GoogleDocsCloneWeb.ErrorHTML, json: GoogleDocsCloneWeb.ErrorJSON],
    layout: false
  ],
  pubsub_server: GoogleDocsClone.PubSub,
  live_view: [signing_salt: "jDQrL8qZ"]

# Configure esbuild (the version is required)
config :esbuild,
  version: "0.28.2",
  google_docs_clone: [
    args:
      ~w(app=js/app.js design=js/design.js design_history=js/design_history.js history=js/history.js home=js/home.js no_access=js/no_access.js fonts=css/fonts.css --bundle --format=esm --target=es2022 --outdir=../priv/static/assets --loader:.woff2=file --asset-names=fonts/[name] --external:/fonts/* --external:/images/*),
    cd: Path.expand("../assets", __DIR__),
    env: %{"NODE_PATH" => Path.expand("../deps", __DIR__)}
  ]

# Configure tailwind (the version is required)
config :tailwind,
  version: "4.3.5",
  google_docs_clone: [
    args: ~w(
      --input=css/app.css
      --output=../priv/static/assets/app.css
    ),
    cd: Path.expand("../assets", __DIR__)
  ]

# Configures Elixir's Logger
config :logger, :default_formatter,
  format: "$time $metadata[$level] $message\n",
  metadata: [:request_id]

# Use Jason for JSON parsing in Phoenix
config :phoenix, :json_library, Jason

# Import environment specific config. This must remain at the bottom
# of this file so it overrides the configuration defined above.
import_config "#{config_env()}.exs"
