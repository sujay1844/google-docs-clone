import Delta from "quill-delta";
import { allowEditing, canEdit, watchAccess } from "./access";
import { followEdit, receiveThreads, setCommentRole, startComments } from "./comments";
import { channel } from "./document_socket";
import { quill } from "./editor";
import { composed } from "./quill";
import { onArrival } from "./people";
import { openSession } from "./session";
import { watchInlineShortcuts } from "./shortcuts";
import { showCursor, transformCursors } from "./text_cursors";
import { setDefaultTitle } from "./title";

const CURSOR_THROTTLE_MS = 50;
const MAX_FIRST_LINE = 80;

const formatting = document.getElementById("formatting");
const earlyCursors = new Map(); // Cursors that refer to operations we don't have yet
let cursorTimer = null;

watchAccess(({ role, canEdit, isEnabled }) => {
  quill.enable(isEnabled);
  formatting.hidden = !canEdit;
  setCommentRole(role);
  if (!role) quill.setContents([], "api");
});

// A document without a title goes by its first line, see documents.ex.
quill.on("text-change", () => {
  const firstLine = quill.getText().match(/\S.*/)?.[0].slice(0, MAX_FIRST_LINE).toWellFormed().trim();
  setDefaultTitle(firstLine || "Untitled document");
});

const sendCursor = () => {
  cursorTimer ??= setTimeout(() => {
    cursorTimer = null;
    // Others can't place our cursor until they have our edits. It's sent again then.
    if (!sync.saved || !channel.canPush()) return;
    channel.push("cursor", { revision: sync.revision, range: quill.getSelection() });
  }, CURSOR_THROTTLE_MS);
};

const { sync, onEdit, connect } = await openSession({
  load: (contents) => quill.setContents(contents, "api"),
  contents: () => quill.getContents().ops,
  apply: (delta, author) => {
    quill.updateContents(delta, "api");
    transformCursors(delta, author);
    followEdit(delta);
  },
  busy: () => (quill.composition.isComposing ? composed(quill) : null),
  onOperation: () => {
    earlyCursors.forEach(receiveCursor);
    receiveThreads();
  },
  onSaved: sendCursor,
  onSynced: ({ threads }) => receiveThreads(threads),
  onEnter: () => quill.focus(),
});
quill.history.clear();
allowEditing();

quill.on("text-change", (delta, before, source) => {
  if (source !== "user") return;
  transformCursors(delta);
  followEdit(delta);
  const correction = sync.edit(new Delta(delta), before);
  if (correction.length() > 0) quill.updateContents(correction, "api");
  onEdit();
});
watchInlineShortcuts(quill);
startComments(sync);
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

quill.on("selection-change", sendCursor);
onArrival(sendCursor);
channel.on("cursor", receiveCursor);
connect();

// For the browser tests and debugging.
window.editor = quill;
