defmodule GoogleDocsCloneWeb.Router do
  use GoogleDocsCloneWeb, :router

  import GoogleDocsCloneWeb.UserAuth, only: [fetch_current_user: 2, redirect_if_logged_in: 2]

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :fetch_flash
    plug :put_root_layout, html: {GoogleDocsCloneWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
    plug :fetch_current_user
  end

  pipeline :public do
    plug :accepts, ["html"]
    plug :put_secure_browser_headers
  end

  pipeline :images do
    plug :put_secure_browser_headers
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  scope "/", GoogleDocsCloneWeb do
    pipe_through :browser

    get "/", PageController, :home
    get "/ping", PageController, :ping
    delete "/log-out", UserController, :log_out
  end

  scope "/", GoogleDocsCloneWeb do
    pipe_through [:browser, :redirect_if_logged_in]

    post "/log-in", UserController, :log_in
    get "/auth/google/callback", UserController, :google_callback
    get "/invite", UserController, :invite
    post "/invite", UserController, :accept_invite
  end

  # Websites that were published. They don't get to see who's visiting.
  scope "/p", GoogleDocsCloneWeb do
    pipe_through :public

    get "/:slug", SiteController, :show
    get "/:slug/:path", SiteController, :show
  end

  scope "/images", GoogleDocsCloneWeb do
    pipe_through :images

    get "/:id", ImageController, :show
  end

  scope "/document", GoogleDocsCloneWeb do
    pipe_through :browser

    post "/", DocumentController, :create
    get "/:id", DocumentController, :show
    get "/:id/history", DocumentController, :history
    post "/:id/restore", DocumentController, :restore
    post "/:id/images", ImageController, :create
    get "/:id/export/:format", DocumentController, :export
    post "/:id/trash", DocumentController, :trash
    delete "/:id/trash", DocumentController, :restore_from_trash
    delete "/:id", DocumentController, :delete
    delete "/:id/visit", DocumentController, :forget
  end

  # Other scopes may use custom stacks.
  # scope "/api", GoogleDocsCloneWeb do
  #   pipe_through :api
  # end

  # Enable LiveDashboard in development
  if Application.compile_env(:google_docs_clone, :dev_routes) do
    # If you want to use the LiveDashboard in production, you should put
    # it behind authentication and allow only admins to access it.
    # If your application does not have an admins-only section yet,
    # you can use Plug.BasicAuth to set up some basic authentication
    # as long as you are also using SSL (which you should anyway).
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through :browser

      live_dashboard "/dashboard", metrics: GoogleDocsCloneWeb.Telemetry
    end
  end
end
