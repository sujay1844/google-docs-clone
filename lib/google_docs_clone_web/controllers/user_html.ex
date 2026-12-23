defmodule GoogleDocsCloneWeb.UserHTML do
  use GoogleDocsCloneWeb, :html

  embed_templates "user_html/*"

  attr :name, :string, required: true
  attr :label, :string, required: true
  attr :errors, :list, default: []
  attr :rest, :global, include: ~w(type value autocomplete required minlength maxlength)

  def input(assigns) do
    ~H"""
    <label class="block">
      <span class="text-sm font-medium">{@label}</span>
      <input
        name={@name}
        aria-invalid={@errors != [] && "true"}
        class="mt-1 block w-full rounded-md border border-slate-400 px-3 py-2"
        {@rest}
      />
      <span :for={{message, _} <- @errors} class="mt-1 block text-sm text-red-700">
        {@label} {message}
      </span>
    </label>
    """
  end

  slot :inner_block, required: true

  def submit(assigns) do
    ~H"""
    <button class="w-full cursor-pointer rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700">
      {render_slot(@inner_block)}
    </button>
    """
  end
end
