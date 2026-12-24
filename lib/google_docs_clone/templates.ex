defmodule GoogleDocsClone.Templates do
  @moduledoc "What new documents can start from."

  alias GoogleDocsClone.Markdown

  @templates [
    {"meeting", "Meeting notes",
     """
     # Meeting notes

     **Date:**

     **People:**

     ## Agenda

     1. What happened since last time
     2. What we need to decide

     ## Notes

     - Write down what matters, not everything

     ## Next steps

     - [ ] Who does what by when
     """},
    {"plan", "Project plan",
     """
     # Project plan

     > In one sentence: what will be different when this is done?

     ## Goals

     - The most important result
     - What we leave out on purpose

     ## Milestones

     | Milestone | Who | When |
     | --- | --- | --- |
     | First version | | |
     | Everyone can use it | | |

     ## Risks

     1. What could go wrong, and what we do then
     """},
    {"todo", "To-do list",
     """
     # To-do list

     ## Today

     - [ ] The one thing that has to happen
     - [ ] Something small
     - [x] Make a list

     ## This week

     - [ ] Something that can wait

     ## Someday

     - [ ] Something nice
     """}
  ]
  @names Enum.map(@templates, fn {name, title, _} -> {name, title} end)
  @documents Map.new(@templates, fn {name, title, text} ->
               {name, %{title: title, delta: Markdown.to_delta(text)}}
             end)

  @doc "All templates as `{name, title, document}`, in order."
  def all, do: for({name, title} <- @names, do: {name, title, @documents[name].delta})

  @doc "The title and content for a new document, or nil when there's no such template."
  def get(name), do: @documents[name]
end
