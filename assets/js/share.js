import { channel } from "./document_socket";

const dialog = document.getElementById("share-dialog");
const copyLink = document.getElementById("copy-link");
const form = document.getElementById("share-form"); // Only the owner has the rest
const members = document.getElementById("members");
const linkRole = document.getElementById("link-role");
const error = document.getElementById("share-error");

const showError = (message = "") => (error.textContent = message);

const push = (event, payload) =>
  channel
    .push(event, payload)
    .receive("ok", (settings) => {
      showError();
      render(settings);
    })
    .receive("error", ({ reason }) => showError(reason))
    .receive("timeout", () => showError("That didn't work. Check your connection."));

const renderMember = ({ email, role }) => {
  const row = document.getElementById("member").content.firstElementChild.cloneNode(true);
  row.querySelector("span").textContent = email;
  const select = row.querySelector("select");
  select.value = role;
  select.setAttribute("aria-label", `What ${email} can do`);
  select.addEventListener("change", () => push("sharing:member", { email, role: select.value || null }));
  return row;
};

const render = (settings) => {
  linkRole.value = settings.link_role ?? "";
  members.replaceChildren(...settings.members.map(renderMember));
};

document.getElementById("share").addEventListener("click", () => {
  dialog.showModal();
  if (form) push("sharing", {});
});

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const { email, role } = Object.fromEntries(new FormData(form));
  push("sharing:member", { email, role }).receive("ok", () => form.reset());
});
linkRole?.addEventListener("change", () => push("sharing:link", { role: linkRole.value || null }));

copyLink.addEventListener("click", async () => {
  await navigator.clipboard.writeText(location.origin + location.pathname);
  copyLink.textContent = "Link copied";
  setTimeout(() => (copyLink.textContent = "Copy link"), 2000);
});
