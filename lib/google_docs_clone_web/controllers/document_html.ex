defmodule GoogleDocsCloneWeb.DocumentHTML do
  use GoogleDocsCloneWeb, :html

  alias GoogleDocsClone.Documents

  embed_templates "document_html/*"

  attr :path, :string, required: true

  def icon(assigns) do
    ~H"""
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={@path} />
    </svg>
    """
  end

  defp inline_formats do
    [
      {"bold", "Bold"},
      {"italic", "Italic"},
      {"underline", "Underline"},
      {"strike", "Strikethrough"},
      {"code", "Code"}
    ]
  end

  defp table_actions do
    [
      {"insertRowAbove", "Row above"},
      {"insertRowBelow", "Row below"},
      {"insertColumnLeft", "Column left"},
      {"insertColumnRight", "Column right"},
      {"deleteRow", "Delete row"},
      {"deleteColumn", "Delete column"},
      {"deleteTable", "Delete table"}
    ]
  end
end
