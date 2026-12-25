defmodule GoogleDocsCloneWeb.DocumentHTML do
  use GoogleDocsCloneWeb, :html

  import Phoenix.HTML.Form, only: [options_for_select: 2]

  alias GoogleDocsClone.Sharing

  embed_templates "document_html/*"

  attr :id, :string, required: true
  attr :kind, :string, required: true
  attr :role, :string, required: true
  attr :title, :string, required: true
  slot :inner_block
  slot :menu

  @doc "The top of the page for a document or a design. The buttons between are different."
  def document_header(assigns)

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

  defp history_json(%{base: base, operations: operations}) do
    operations =
      for operation <- operations do
        operation
        |> Map.take([:revision, :delta, :user_id, :author])
        |> Map.put(:at, operation.inserted_at)
      end

    # Escapes "<", so that no text in a document can end the script.
    Jason.encode!(%{base: base, operations: operations}, escape: :html_safe)
  end

  defp role_options do
    options_for_select(
      [{"Can view", "viewer"}, {"Can comment", "commenter"}, {"Can edit", "editor"}],
      "editor"
    )
  end

  defp inline_formats do
    [
      {"bold", "Bold", "B"},
      {"italic", "Italic", "I"},
      {"underline", "Underline", "U"},
      {"strike", "Strikethrough", nil},
      {"code", "Code", nil}
    ]
  end

  # With the key for each, see design/shortcuts.js
  defp tools do
    [
      {"select", "Select", "V", "m5 3 14 8-6 2-2 6z"},
      {"frame", "Frame", "F", "M7 3v18M17 3v18M3 7h18M3 17h18"},
      {"text", "Text", "T", "M5 7V5h14v2M12 5v14M9 19h6"},
      {"rect", "Rectangle", "R", "M4 6h16v12H4z"},
      {"ellipse", "Ellipse", "O", "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z"},
      {"comment", "Comment", "C", "M4 5h16v11H9l-5 4z"}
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
