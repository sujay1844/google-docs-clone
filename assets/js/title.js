import { channel } from "./document_socket";

const SAVE_DELAY_MS = 300;

const input = document.getElementById("title");
let saved = input.value; // Latest title from the server
let dirty = false;       // Whether the input has changes the server hasn't confirmed
let saveTimer = null;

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
  });
};

const receiveTitle = ({ title }) => {
  saved = title;
  render();
};

input.addEventListener("input", () => {
  dirty = true;
  render();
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

export { syncTitle };
