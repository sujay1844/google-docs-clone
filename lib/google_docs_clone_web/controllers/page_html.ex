defmodule GoogleDocsCloneWeb.PageHTML do
  @moduledoc """
  This module contains pages rendered by PageController.
  """
  use GoogleDocsCloneWeb, :html

  alias GoogleDocsClone.{Design, Export, Templates}

  embed_templates "page_html/*"

  attr :kind, :string, default: "document"
  attr :contents, :any, required: true

  # The top of a page, a lot smaller. It's only a picture, so it's hidden from screen readers.
  defp thumbnail(%{kind: "design"} = assigns) do
    assigns = assign(assigns, :page, assigns.contents |> Design.Tree.pages() |> List.first())

    ~H"""
    <div class="design-thumbnail" aria-hidden="true">
      <div :if={@page} inert style={"--width:#{@page.layer["w"] || 100}px"}>
        {@page |> Design.HTML.page() |> raw()}
      </div>
    </div>
    """
  end

  defp thumbnail(assigns) do
    ~H"""
    <div class="h-36 overflow-hidden bg-white" aria-hidden="true">
      <div class="document w-[calc(100%/0.3)] origin-top-left scale-[0.3] px-[4rem] py-[3.5rem] select-none">
        {@contents |> Export.HTML.render() |> raw()}
      </div>
    </div>
    """
  end

  attr :action, :string, required: true
  attr :method, :string, default: "post"
  attr :confirm, :string, default: nil
  slot :inner_block, required: true

  defp menu_action(assigns) do
    ~H"""
    <.form for={%{}} action={@action} method={@method} data-confirm={@confirm}>
      <button class="menu-item">{render_slot(@inner_block)}</button>
    </.form>
    """
  end

  defp views,
    do: [{nil, "All"}, {"owned", "Owned by me"}, {"shared", "Shared"}, {"trash", "Trash"}]

  defp view_path(view, search) do
    params = for {key, value} <- [view: view, q: search], value not in [nil, ""], do: {key, value}
    ~p"/?#{params}"
  end

  defp nothing_here(%{search: search}) when search != "", do: "Nothing matches “#{search}”."
  defp nothing_here(%{view: "trash"}), do: "The trash is empty."
  defp nothing_here(%{view: "shared"}), do: "What others share with you shows up here."
  defp nothing_here(%{view: "owned"}), do: "What you make shows up here."

  defp nothing_here(%{current_user: nil}),
    do: "Documents and designs you open in this browser will be listed here."

  defp nothing_here(_assigns), do: "Documents and designs you open will be listed here."
end
