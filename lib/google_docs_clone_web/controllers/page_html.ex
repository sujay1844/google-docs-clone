defmodule GoogleDocsCloneWeb.PageHTML do
  @moduledoc """
  This module contains pages rendered by PageController.
  """
  use GoogleDocsCloneWeb, :html

  alias GoogleDocsClone.Documents

  embed_templates "page_html/*"
end
