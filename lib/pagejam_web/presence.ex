defmodule PagejamWeb.Presence do
  @moduledoc """
  Tracks who has each document open.
  """

  use Phoenix.Presence, otp_app: :pagejam, pubsub_server: Pagejam.PubSub
end
