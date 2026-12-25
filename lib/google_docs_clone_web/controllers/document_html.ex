defmodule GoogleDocsCloneWeb.DocumentHTML do
  use GoogleDocsCloneWeb, :html

  import Phoenix.HTML.Form, only: [options_for_select: 2]

  alias GoogleDocsClone.{Documents, Sharing}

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
