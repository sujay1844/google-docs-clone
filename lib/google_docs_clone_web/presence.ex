defmodule GoogleDocsCloneWeb.Presence do
  @moduledoc """
  Tracks who has each document open.
  """

  use Phoenix.Presence, otp_app: :google_docs_clone, pubsub_server: GoogleDocsClone.PubSub
end
