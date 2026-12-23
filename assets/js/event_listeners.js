import { channel, join } from "./document_socket";
import { quill, Delta } from "./quill";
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
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

let currentRevision = window.props.revision;
let pending = null;     // Delta in flight, awaiting echo from server
let pendingId = null;   // Server echoes this id back so we can recognize our own op
let buffer = null;      // Local edits composed since `pending` was sent
const waiting = new Map(); // Operations received ahead of the next revision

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

quill.on("text-change", (delta, _old, source) => {
  if (source !== "user") return;
  const d = new Delta(delta);
  if (pending) {
    buffer = buffer ? buffer.compose(d) : d;
  } else {
    setPending(d);
  }
});

const applyOperation = ({ delta, revision, id }) => {
  currentRevision = revision;

  if (id && id === pendingId) {
    const next = buffer;
    buffer = null;
    setPending(next);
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
};

const receive = (operation) => {
  if (operation.revision <= currentRevision) return;
  waiting.set(operation.revision, operation);

  let next;
  while ((next = waiting.get(currentRevision + 1))) {
    waiting.delete(next.revision);
    applyOperation(next);
  }
};

channel.on("operation", receive);

// Runs on every (re)join: fetch what we missed, then resend any unconfirmed edit.
join.receive("ok", () => {
  channel
    .push("sync", { revision: currentRevision })
    .receive("ok", ({ operations }) => {
      operations.forEach(receive);
      send();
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
