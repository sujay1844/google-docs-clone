defmodule Pagejam.Templates do
  @moduledoc "What new documents can start from."

  alias Pagejam.Markdown

  @templates [
    {"meeting", "Meeting notes",
     """
     # Meeting notes

     **Date:** Monday, 10:30 am

     **People:** Ananya, Karthik, Imran, Deepa (from a cab near Silk Board)

     ## Agenda

     1. Payments that time out at lunch
     2. Who is on call over Dasara

     ## Notes

     - UPI is slowest between 1 and 2 pm. Try again once, then tell the user.
     - No deploys after 4 pm on Friday, not even small ones

     ## Next steps

     - [ ] Karthik fixes the flaky payment test by Wednesday
     - [ ] Ananya shares the on-call list before the long weekend
     """},
    {"plan", "Project plan",
     """
     # Project plan

     > In one sentence: nobody has to ask "what's for lunch?" on Slack again.

     ## Goals

     - Order lunch for the whole team in under a minute
     - Split the bill over UPI
     - Left out on purpose: settling dosa or biryani

     ## Milestones

     | Milestone | Who | When |
     | --- | --- | --- |
     | Our team orders with it | Meera | End of June |
     | The whole floor uses it | Imran | Before Diwali |

     ## Risks

     1. It rains at 5 and everyone leaves early, so demos are in the morning
     """},
    {"todo", "To-do list",
     """
     # To-do list

     ## Today

     - [ ] Review Karthik's PR before he asks again
     - [ ] Recharge the metro card
     - [x] Filter coffee

     ## This week

     - [ ] Upgrade Postgres on staging
     - [ ] Ask the landlord about the deposit, again

     ## Someday

     - [ ] Nandi Hills at sunrise
     - [ ] Finish that side project
     """}
  ]
  @names Enum.map(@templates, fn {name, title, _} -> {name, title} end)
  @documents Map.new(@templates, fn {name, title, text} ->
               {name, %{title: title, delta: Markdown.convert(text)}}
             end)

  @doc "All templates as `{name, title, document}`, in order."
  def all, do: for({name, title} <- @names, do: {name, title, @documents[name].delta})

  @doc "The title and content for a new document, or nil when there's no such template."
  def get(name), do: @documents[name]
end
