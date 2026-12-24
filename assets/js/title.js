import { channel } from "./document_socket";

const SAVE_DELAY_MS = 300;

const input = document.getElementById("title");
let saved = input.value; // Latest title from the server
let dirty = false;       // Whether the input has changes the server hasn't confirmed
let saveTimer = null;
let onChange = () => {};

const render = () => {
  if (!dirty) input.value = saved;
  document.title = `${input.value.trim() || input.placeholder} - Google Docs Clone`;
};

const save = () => {
  clearTimeout(saveTimer);
  if (!dirty || !channel.canPush()) return;

  const title = input.value;
  channel.push("title", { title }).receive("ok", () => {
    if (input.value !== title) return;
    dirty = false;
    render();
    onChange();
  });
};

const receiveTitle = ({ title }) => {
  saved = title;
  render();
};

input.addEventListener("input", () => {
  dirty = true;
  render();
  onChange();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_DELAY_MS);
});
input.addEventListener("change", save);
channel.on("title", receiveTitle);

// After every (re)join: catch up, then resend a title that wasn't confirmed.
const syncTitle = (title) => {
  receiveTitle({ title });
  save();
};

const unsentTitle = () => (dirty ? input.value : null);

// `title` is one that a closed tab didn't send.
const startTitle = (title, listener) => {
  onChange = listener;
  if (dirty || typeof title !== "string") return;
  input.value = title;
  dirty = true;
  render();
};

export { startTitle, syncTitle, unsentTitle };
