defmodule GoogleDocsCloneWeb.SiteControllerTest do
  use GoogleDocsCloneWeb.ConnCase

  alias GoogleDocsClone.{Documents, DocumentServer, Site}
  alias GoogleDocsClone.Design.Starters

  @home %{"type" => "frame", "name" => "Home", "order" => "B", "w" => 1280, "h" => 800}

  defp publish(design, title \\ "Our café") do
    %{id: id} = Documents.create(nil, title, design, "design")
    {:ok, site} = Site.publish(id)
    site
  end

  test "designs start empty or from a template, with only what a design can have", %{conn: conn} do
    for name <- ["", "website", "no-such-template"] do
      path = conn |> post(~p"/document", %{"design" => name}) |> redirected_to()
      html = conn |> get(path) |> html_response(200)
      assert html =~ "design.js"
      assert html =~ "Share this design"
    end

    for {name, _title} <- Starters.all() do
      %{design: design} = Starters.get(name)
      change = Map.new(design, fn {id, layer} -> {id, %{"new" => layer}} end)
      assert GoogleDocsClone.Design.valid?(change)
      assert GoogleDocsClone.Design.apply(%{}, change) == {:ok, design}
    end
  end

  test "anyone can open the pages of a website", %{conn: conn} do
    site =
      publish(%{
        "home" => @home,
        "about" => %{@home | "name" => "Über uns!", "order" => "C"},
        "same" => %{@home | "name" => "uber uns", "order" => "D"},
        "title" => %{
          "type" => "text",
          "parent" => "home",
          "order" => "B",
          "text" => "<b>Hi</b>",
          "tag" => "h1",
          "link" => "page:about"
        },
        "gone" => %{
          "type" => "text",
          "parent" => "home",
          "order" => "C",
          "text" => "Old",
          "link" => "page:deleted"
        },
        "secret" => %{
          "type" => "text",
          "parent" => "home",
          "order" => "D",
          "text" => "Secret",
          "hidden" => true
        }
      })

    assert site.slug =~ ~r/^our-cafe-[a-z2-7]{8}$/
    conn = get(conn, ~p"/p/#{site.slug}")
    html = html_response(conn, 200)
    assert html =~ "<title>Our café</title>"
    assert html =~ "&lt;b&gt;Hi&lt;/b&gt;"
    assert html =~ ~s(href="/p/#{site.slug}/uber-uns")
    refute html =~ "page:deleted"
    refute html =~ "Secret"
    refute html =~ "<script"
    assert [policy] = get_resp_header(conn, "content-security-policy")
    assert policy =~ "default-src 'none'"

    assert conn |> get(~p"/p/#{site.slug}/uber-uns") |> html_response(200) =~
             "Über uns! - Our café"

    assert conn |> get(~p"/p/#{site.slug}/uber-uns-2") |> html_response(200)
    assert conn |> get(~p"/p/#{site.slug}/other") |> html_response(404)
    assert conn |> get(~p"/p/nothing") |> html_response(404)
  end

  test "a website is gone while its design is in the trash, and for good after that", %{
    conn: conn
  } do
    %{slug: slug, document_id: id} = publish(%{"home" => @home})
    Documents.trash(id)
    assert conn |> get(~p"/p/#{slug}") |> html_response(404)
    Documents.restore(id)
    assert conn |> get(~p"/p/#{slug}") |> html_response(200)
    Documents.trash(id)
    Documents.delete(id)
    assert Site.get(id) == nil
  end

  test "publishing again keeps the address, and needs a page", %{conn: conn} do
    %{slug: slug, document_id: id} = publish(%{"home" => @home})
    author = %{user_id: nil, name: "Ann"}

    change = %{
      "t" => %{"new" => %{"type" => "text", "parent" => "home", "order" => "B", "text" => "New"}}
    }

    :ok = DocumentServer.apply_delta(id, "op-1", change, 0, author)
    refute conn |> get(~p"/p/#{slug}") |> html_response(200) =~ "New"
    assert {:ok, %{slug: ^slug}} = Site.publish(id)
    assert conn |> get(~p"/p/#{slug}") |> html_response(200) =~ "New"
    :ok = DocumentServer.apply_delta(id, "op-2", %{"home" => %{"del" => true}}, 1, author)
    assert {:error, _} = Site.publish(id)
  end
end
