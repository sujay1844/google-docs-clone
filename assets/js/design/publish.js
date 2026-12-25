import { store } from "./canvas.js";
import { nameOf } from "./edits.js";
import { pagesOf } from "./tree.js";
import { channel } from "../document_socket.js";

const dialog = document.getElementById("publish");
const link = document.getElementById("site-link");
const state = document.getElementById("site-state");
const pages = document.getElementById("site-pages");
const error = document.getElementById("publish-error");
const publish = document.getElementById("publish-now");
const unpublish = document.getElementById("unpublish");
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

let session = null;
let site = {};

const render = () => {
  dialog.querySelectorAll("[data-shown]").forEach((element) => (element.hidden = (element.dataset.shown === "published") !== Boolean(site.path)));
  if (site.path) {
    link.href = site.path;
    link.textContent = location.origin + site.path;
  }
  const isLatest = site.path && site.revision === session.sync.revision && session.sync.saved;
  state.textContent = !site.path ? "" : isLatest ? "This is the latest version." : `Published ${time.format(new Date(site.at))}. You changed the design since then.`;
  const names = pagesOf(store.tree).map(nameOf);
  pages.textContent = names.length === 0 ? "" : `${names.length === 1 ? "Page" : "Pages"}: ${names.join(", ")}`;
  publish.textContent = site.path ? "Publish changes" : "Publish";
  publish.disabled = Boolean(isLatest);
};

const push = (event) => {
  error.textContent = "";
  channel
    .push(event, {})
    .receive("ok", (result) => {
      site = result;
      render();
    })
    .receive("error", ({ reason }) => (error.textContent = reason === "forbidden" ? "Only the owner can publish this." : reason))
    .receive("timeout", () => (error.textContent = "That didn't work. Check your connection."));
};

export const startPublishing = (opened) => {
  if (!dialog) return; // Not for this person
  session = opened;
  document.querySelectorAll("[data-open-publish]").forEach((button) =>
    button.addEventListener("click", () => {
      render();
      dialog.showModal();
      push("site");
    }),
  );
  publish.addEventListener("click", () => {
    if (!session.sync.saved) return (error.textContent = "Your last changes aren't saved yet. Try again in a moment.");
    push("site:publish");
  });
  unpublish.addEventListener("click", () => confirm("Take the website offline? Nobody can open its address until you publish again.") && push("site:unpublish"));
};
