import { channel, join } from "./document_socket";
import { quill, Delta } from "./quill";
import { clientId } from "./identity";
import { onArrival, showCursor, transformCursors, transformRange } from "./people";
import { syncTitle } from "./title";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { emojify } from "node-emoji";

marked.use({ gfm: true });

const parseMarkdown = (str) =>
  DOMPurify.sanitize(
    marked.parse(str.replace(/(:[a-z0-9_+-]+:)/gi, (m) => emojify(m))),
  );

const decodeUtf8FromBase64 = (b64) => {
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

const newOpId = () =>
  `${clientId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const authorOf = (opId) => opId?.split("-")[0];

const CURSOR_THROTTLE_MS = 50;
const MAX_RECENT = 100;

let currentRevision = window.props.revision;
let pending = null;     // Delta in flight, awaiting echo from server
let pendingId = null;   // Server echoes this id back so we can recognize our own op
let buffer = null;      // Local edits composed since `pending` was sent
const waiting = new Map(); // Operations received ahead of the next revision
const recent = [];         // Latest operations, for updating cursors sent before them
const earlyCursors = new Map(); // Cursors that refer to operations we don't have yet
let cursorTimer = null;

const send = () => {
  if (!pending || !channel.canPush()) return;
  channel.push("operation", {
    delta: pending,
    revision: currentRevision,
    id: pendingId,
  });
};

const setPending = (delta) => {
  pending = delta;
  pendingId = delta && newOpId();
  send();
};

const sendCursor = () => {
  cursorTimer ??= setTimeout(() => {
    cursorTimer = null;
    const range = quill.getSelection();
    // Others can't place our cursor until they have our edits. It's sent again then.
    if (pending || !channel.canPush()) return;
    channel.push("cursor", { revision: currentRevision, range });
  }, CURSOR_THROTTLE_MS);
};

quill.on("selection-change", sendCursor);
onArrival(sendCursor);

quill.on("text-change", (delta, _old, source) => {
  if (source !== "user") return;
  const d = new Delta(delta);
  transformCursors(d);
  if (pending) {
    buffer = buffer ? buffer.compose(d) : d;
  } else {
    setPending(d);
  }
});

const applyOperation = (operation) => {
  const { delta, revision, id } = operation;
  currentRevision = revision;
  recent.push(operation);
  if (recent.length > MAX_RECENT) recent.shift();

  if (id && id === pendingId) {
    const next = buffer;
    buffer = null;
    setPending(next);
    sendCursor();
    return;
  }

  let remote = new Delta(delta);
  if (pending) {
    const newRemote = pending.transform(remote, false);
    pending = remote.transform(pending, true);
    remote = newRemote;
  }
  if (buffer) {
    const newRemote = buffer.transform(remote, false);
    buffer = remote.transform(buffer, true);
    remote = newRemote;
  }
  quill.updateContents(remote, "api");
  transformCursors(remote, authorOf(id));
};

const receive = (operation) => {
  if (operation.revision <= currentRevision) return;
  waiting.set(operation.revision, operation);

  let next;
  while ((next = waiting.get(currentRevision + 1))) {
    waiting.delete(next.revision);
    applyOperation(next);
  }
  earlyCursors.forEach(receiveCursor);
};

const receiveCursor = (cursor) => {
  const { id, revision, range } = cursor;
  if (revision > currentRevision) {
    earlyCursors.set(id, cursor);
    return;
  }
  earlyCursors.delete(id);

  const missed = recent.filter((operation) => operation.revision > revision);
  if (missed.length < currentRevision - revision) return;

  const deltas = [...missed.map(({ delta }) => new Delta(delta)), pending, buffer];
  showCursor(
    id,
    range && deltas.filter(Boolean).reduce((r, delta) => transformRange(r, delta), range),
  );
};

channel.on("operation", receive);
channel.on("cursor", receiveCursor);

// Runs on every (re)join: fetch what we missed, then resend any unconfirmed edit.
join.receive("ok", () => {
  channel
    .push("sync", { revision: currentRevision })
    .receive("ok", ({ title, operations }) => {
      syncTitle(title);
      operations.forEach(receive);
      send();
      sendCursor();
    });
});

channel.on("error", ({ reason }) => {
  console.error("server rejected operation:", reason);
  quill.disable();
  document.getElementById("save-error").hidden = false;
});

const updatePreview = () => {
  const preview = document.getElementById("preview");
  preview.innerHTML = parseMarkdown(quill.getText());
};
quill.on("text-change", updatePreview);

quill.setContents(
  new Delta().insert(decodeUtf8FromBase64(window.props.document_content)),
  "api",
);
updatePreview();
