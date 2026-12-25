defmodule GoogleDocsCloneWeb.Components do
  @moduledoc "What several pages use."
  use Phoenix.Component

  attr :class, :string, required: true

  def logo(assigns) do
    ~H"""
    <svg viewBox="0 0 24 24" fill="currentColor" class={@class} aria-hidden="true">
      <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm7 1.5V9h5.5L13 3.5ZM8 12v1.5h8V12H8Zm0 4v1.5h6V16H8Z" />
    </svg>
    """
  end

  @doc "A button that opens a menu, see menus.js."
  attr :label, :string, required: true
  attr :class, :string, default: ""
  slot :inner_block, required: true

  def menu(assigns) do
    ~H"""
    <details class={["menu", @class]}>
      <summary aria-label={@label} title={@label}>
        <svg viewBox="0 0 24 24" fill="currentColor" class="size-5" aria-hidden="true">
          <path d="M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
        </svg>
      </summary>
      <div>{render_slot(@inner_block)}</div>
    </details>
    """
  end
end
