# Pagejam

Pagejam lets several people write documents and design websites together, and see each other's changes as they happen. Markdown works while typing: `# ` starts a heading, `- ` a list, `[] ` a to-do list, `> ` a quote, ` ``` ` a code block, `---` a divider, and `**bold**`, `_italic_`, `~~strikethrough~~` and `` `code` `` format text. Pictures can be pasted, dropped or picked, and are kept in the database with everything else.

https://github.com/user-attachments/assets/0f6df37b-0cc0-4a2a-ab63-b7cb5cd66f0d

| Write a document together | Design a website together |
| --- | --- |
| ![A document with the cursors of two other people in it](docs/document.jpg) | ![A design in which one person types, one drags a card and one selects a quote](docs/design.jpg) |
| **Talk about it in comments** | **Publish it** |
| ![A comment and a reply on a price, while two other people keep working](docs/comment.jpg) | ![The published website](docs/website.jpg) |

- Frontend: The frontend text editor is powered by Quill.js, a powerful, rich text editor. Used here because it provides consistent APIs for obtaining and applying deltas to the document.
- Backend: The server-side logic is handled by Phoenix, which provides real-time communication via Channels (web-sockets). SQLite is used as a database to store operations on each document.

The home page searches the titles and text of your documents. New ones can start from a template, a copy or a Markdown file, and every document can be downloaded as a Word or Markdown file, or printed. A document without a title goes by its first line, and documents nobody wrote anything in are left out. What you move to the trash stays there until you restore or delete it.

Documents that were opened on a device before can be read and edited there without a connection. Edits are kept in the browser, also when the tab is closed, and sent once the document is open with a connection. Browsers only allow this on `https` addresses and `localhost`. Logging out removes the documents from the device.

# Designs

Next to documents there are designs: pages that several people draw together, and that can be published as a website. A design starts empty or from the Website template.

- Frames, text, shapes and pictures go on a canvas. A frame can lay out what's in it as a row, a column or a grid, and change to a column on tablets or phones. Insert has whole sections, such as prices or a footer.
- Anything can be made reusable. Its copies follow the original, except for what was changed in a copy.
- Everyone sees each other's pointer, selection and dragging while it happens. Comments are pinned to a place in the design. Version history works like that of documents.
- Preview shows the pages on a computer, a tablet and a phone. Publish gives them an address that anyone can open, also when the design is private. Later changes only show there after publishing again.

The server makes the published pages without any scripts. The browser and the server each have their own code for how a layer looks, and a test compares the two, so that a website looks like its design.

# How it works: Operational Transformation Algorithm

Operational Transformation (OT) is a foundational technique for maintaining consistency in collaborative text editors. It enables multiple users to simultaneously edit shared documents by ensuring that operations (e.g., insert, delete) from different users are applied in a consistent order across all instances.

1. **Core Operations**: OT handles three primary operations:

   - Insert: Adds content at a specific position.
   - Delete: Removes content from a specific position.
   - Format: Changes how content looks, such as bold text or a heading.

2. **Consistency Model**: OT ensures,

   - Convergence: All users see the same document state after all operations are applied.
   - Causality Preservation: Operations are applied respecting their causal order.
   - Intention Preservation: Intended effects of operations are maintained despite concurrent edits

3. **Transformations**: When operations conflict (e.g., two users edit the same text simultaneously), OT adjusts them using transformation functions. These functions modify operations so they integrate smoothly with concurrent changes, preserving the effects of all operations where possible.

> Reference: David Sun, Steven Xia, Chengzheng Sun, and David Chen. 2004. Operational transformation for collaborative word processing. In Proceedings of the 2004 ACM conference on Computer supported cooperative work (CSCW '04). Association for Computing Machinery, New York, NY, USA, 437–446. https://doi.org/10.1145/1031607.1031681

Designs work the same way, with other operations: adding, deleting and changing layers. When two people change the same property of a layer, such as its color, the last one wins. Text in a layer is merged like text in a document.

# Getting Started

If you have docker installed, you can run the following command to start the server:

```bash
echo "SECRET_KEY_BASE=$(openssl rand -hex 64)" > .env   # first time only
docker compose up --build
```

Documents are kept in the `data` volume.

Now you can visit [`localhost:4000`](http://localhost:4000) from your browser.

To start your Phoenix server locally, you need to have Elixir, Erlang and Node.js installed. You can follow the Elixir instructions [here](https://elixir-lang.org/install.html).

- Run `mix setup` to install and setup dependencies
- Start Phoenix endpoint with `mix phx.server` or inside IEx with `iex -S mix phx.server`

# Logging in with Google

The app works without accounts. Anyone who has the link to a document can edit it then. To let people log in, which gives them private documents to share with others, keeps their list of documents and shows their name on their cursor:

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/auth/overview) and set up its consent screen for external users. Only the default name and email access is needed, so Google doesn't have to review the app.
2. Under Audience, publish the app so that anyone can log in.
3. Under Clients, create a web application with these redirect addresses:
   - `http://localhost:4000/auth/google/callback`
   - `https://<name>.fly.dev/auth/google/callback`
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to what it gives you, in `.env` for Docker or as below for Fly.io.

# Tests

- `mix test` runs the server tests
- `cd assets && npm test` lets simulated people edit a document over bad connections, and checks that they all end up with the same one
- `cd e2e && npm ci && npm test` runs the browser tests in Chrome against a server on port 4000 (set `BASE_URL` to change it). To let three browsers make random edits for longer, run `ROUNDS=50 npx playwright test convergence`. Start that server with a stand-in for Google:

  ```bash
  docker compose -f docker-compose.yml -f e2e/compose.yml up --build
  ```

# Deploying to Fly.io

The app runs on one small machine that sleeps when nobody is connected. [Litestream](https://litestream.io) copies every change to a storage bucket, and a machine with an empty disk starts from that copy. Never run two machines, because each would have its own documents and they would overwrite each other's backups.

1. Create a [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket, and an API token that can read and write objects in it.
2. [Install `flyctl`](https://fly.io/docs/flyctl/install/) and run `fly auth login`.
3. Choose a name for the app and use it in `fly.toml`, for both `app` and `PHX_HOST`.
4. Create the app with `fly apps create <name>`.
5. Run `fly secrets import --stage`, paste these lines with your values, and press Ctrl-D:

   ```
   SECRET_KEY_BASE=<output of openssl rand -hex 64>
   BACKUP_BUCKET=<bucket name>
   BACKUP_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   LITESTREAM_ACCESS_KEY_ID=<from the API token>
   LITESTREAM_SECRET_ACCESS_KEY=<from the API token>
   GOOGLE_CLIENT_ID=<see Logging in with Google>
   GOOGLE_CLIENT_SECRET=<see Logging in with Google>
   INVITE_CODE=<a long code new people need to log in, or leave this line out to let anyone>
   ```

6. Run `fly deploy --ha=false`, now and whenever you want to publish changes.

Without `BACKUP_BUCKET`, the app runs without backups and says so in its logs.
