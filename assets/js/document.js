import Delta from "quill-delta";
import { allowEditing, canEdit, canOpen, pauseEditing } from "./access";
import { followEdit, receiveThreads, startComments } from "./comments";
import { channel, join } from "./document_socket";
import { quill } from "./editor";
import { composed } from "./quill";
import { clientId } from "./identity";
import { onArrival, showCursor, transformCursors } from "./people";
import { watchInlineShortcuts } from "./shortcuts";
import { canKeep, forgetTab, saveTab, takeClosedTabs, updateTab } from "./storage";
import { Sync } from "./sync";
import { startTitle, syncTitle, unsentTitle } from "./title";

const CURSOR_THROTTLE_MS = 50;
const KEEP_DELAY_MS = 250;

const status = document.getElementById("status");
const earlyCursors = new Map(); // Cursors that refer to operations we don't have yet
let cursorTimer = null;
let keepTimer = null;
let isKept = canKeep;

const decodeBase64 = (text) =>
  new TextDecoder().decode(Uint8Array.from(atob(text), (char) => char.charCodeAt(0)));

const showStatus = () => {
  status.dataset.saved = sync.saved;
  if (!channel.canPush()) status.textContent = isKept ? "Offline, kept on this device" : "Offline";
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

const keep = () => {
  clearTimeout(keepTimer);
  keepTimer = null;
  const { document_id, user_id } = window.props;
  const { revision, unsent } = sync;
  const contents = quill.getContents().ops;
  saveTab({ document: document_id, user: user_id, revision, unsent, contents, title: unsentTitle() })
    .then(() => true, () => false)
    .then((succeeded) => {
      isKept = succeeded;
      showStatus();
    });
};
const keepSoon = () => (keepTimer ??= setTimeout(keep, KEEP_DELAY_MS));

const { own, others, title } = await takeClosedTabs({
  document: window.props.document_id,
  user: window.props.user_id,
  revision: window.props.revision,
  canEdit: canEdit(),
}).catch((error) => {
  console.warn("Couldn't look for edits that weren't sent:", error);
  return { others: [] };
});

const send = (operation) => channel.canPush() && channel.push("operation", operation);
const sync = new Sync({
  revision: own?.revision ?? window.props.revision,
  unsent: own?.unsent,
  author: clientId,
  send,
  apply: (delta, author) => {
    quill.updateContents(delta, "api");
    transformCursors(delta, author);
    followEdit(delta);
    keepSoon();
  },
  onSaved: () => {
    if (sync.saved) keepSoon();
    else keep(); // The next edit is on its way. It must not be sent again with another id
    sendCursor();
    showStatus();
  },
});

if (canOpen()) quill.setContents(own?.contents ?? JSON.parse(decodeBase64(window.props.delta)), "api");
quill.history.clear();
allowEditing();

quill.on("text-change", (delta, before, source) => {
  if (source !== "user") return;
  transformCursors(delta);
  followEdit(delta);
  const correction = sync.edit(new Delta(delta), before);
  if (correction.length() > 0) quill.updateContents(correction, "api");
  keepSoon();
  showStatus();
});
watchInlineShortcuts(quill);
startComments(sync);
startTitle(title, keepSoon);
if (canEdit() && quill.getLength() === 1) quill.focus({ preventScroll: true });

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

// Edits from tabs that were closed before they could send them. They arrive here like
// anyone else's.
const closedTabs = others.map(({ id, revision, unsent }) => {
  const leave = () => closedTabs.splice(closedTabs.indexOf(tab), 1);
  const forget = () => {
    leave();
    forgetTab(id);
  };
  // The next edit is on its way. It must not be sent again with another id.
  const onSaved = () =>
    tab.saved ? forget() : updateTab(id, { revision: tab.revision, unsent: tab.unsent });
  const tab = new Sync({ revision, unsent, author: clientId, send, apply() {}, onSaved });
  return Object.assign(tab, { forget, leave });
});

const catchUp = (tab) =>
  channel.push("sync", { revision: tab.revision }).receive("ok", ({ operations }) => {
    operations.forEach((operation) => tab.receive(operation));
    tab.resend();
  });

const held = []; // Operations that arrived while a character is being composed
const receive = (operation) => {
  if (quill.composition.isComposing) {
    held.push(operation);
    if (held.length === 1) composed(quill).then(() => held.splice(0).forEach(receive));
    return;
  }
  [...closedTabs].forEach((tab) => tab.receive(operation));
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
  closedTabs.forEach(catchUp);
  channel
    .push("sync", { revision: sync.revision })
    .receive("ok", ({ title, operations, threads }) => {
      syncTitle(title);
      operations.forEach(receive);
      receiveThreads(threads);
      keep(); // Once it's sent, what we keep has to be the same edit
      sync.resend();
      sendCursor();
      showStatus();
    });
});

channel.on("error", ({ reason, id }) => {
  console.error("server rejected operation:", reason);
  const closedTab = closedTabs.find((tab) => tab.pendingId === id);
  // This person may be able to edit again later. Other edits will never be accepted.
  const forget = reason !== "forbidden";
  if (closedTab) return forget ? closedTab.forget() : closedTab.leave();
  pauseEditing({ forget });
});

// The last moment when a page is sure to run.
document.addEventListener("visibilitychange", () => document.hidden && keepTimer && keep());
addEventListener("beforeunload", (event) => !isKept && !sync.saved && event.preventDefault());
keepSoon();

// For the browser tests and debugging.
window.editor = quill;
