import Delta from "quill-delta";
import { pauseEditing } from "./access";
import { followEdit, receiveThreads, startComments } from "./comments";
import { channel, join } from "./document_socket";
import { quill } from "./editor";
import { clientId } from "./identity";
import { onArrival, showCursor, transformCursors } from "./people";
import { watchInlineShortcuts } from "./shortcuts";
import { Sync } from "./sync";
import { syncTitle } from "./title";

const CURSOR_THROTTLE_MS = 50;

const status = document.getElementById("status");
const earlyCursors = new Map(); // Cursors that refer to operations we don't have yet
let cursorTimer = null;

const decodeBase64 = (text) =>
  new TextDecoder().decode(Uint8Array.from(atob(text), (char) => char.charCodeAt(0)));

const showStatus = () => {
  if (!channel.canPush()) status.textContent = "Offline";
  else status.textContent = sync.saved ? "Saved" : "Saving…";
};

const sendCursor = () => {
  cursorTimer ??= setTimeout(() => {
    cursorTimer = null;
    // Others can't place our cursor until they have our edits. It's sent again then.
    if (!sync.saved || !channel.canPush()) return;
    channel.push("cursor", { revision: sync.revision, range: quill.getSelection() });
  }, CURSOR_THROTTLE_MS);
};

const sync = new Sync({
  revision: window.props.revision,
  author: clientId,
  send: (operation) => channel.canPush() && channel.push("operation", operation),
  apply: (delta, author) => {
    quill.updateContents(delta, "api");
    transformCursors(delta, author);
    followEdit(delta);
  },
  onSaved: () => {
    sendCursor();
    showStatus();
  },
});

quill.setContents(JSON.parse(decodeBase64(window.props.delta)), "api");
quill.history.clear();

quill.on("text-change", (delta, before, source) => {
  if (source !== "user") return;
  transformCursors(delta);
  followEdit(delta);
  sync.edit(new Delta(delta), before);
  showStatus();
});
watchInlineShortcuts(quill);
startComments(sync);

const receiveCursor = (cursor) => {
  const { id, revision, range } = cursor;
  if (revision > sync.revision) {
    earlyCursors.set(id, cursor);
    return;
  }
  earlyCursors.delete(id);
  const located = range && sync.locate(range, revision);
  if (located !== undefined) showCursor(id, located);
};

const receive = (operation) => {
  sync.receive(operation);
  earlyCursors.forEach(receiveCursor);
  receiveThreads();
};

quill.on("selection-change", sendCursor);
onArrival(sendCursor);
channel.on("operation", receive);
channel.on("cursor", receiveCursor);
channel.onError(showStatus);

// Runs on every (re)join: fetch what we missed, then resend any unconfirmed edit.
join.receive("ok", () => {
  channel
    .push("sync", { revision: sync.revision })
    .receive("ok", ({ title, operations, threads }) => {
      syncTitle(title);
      operations.forEach(receive);
      receiveThreads(threads);
      sync.resend();
      sendCursor();
      showStatus();
    });
});

channel.on("error", ({ reason }) => {
  console.error("server rejected operation:", reason);
  pauseEditing();
});

// For the browser tests and debugging.
window.editor = quill;
