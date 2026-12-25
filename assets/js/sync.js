import Delta, { AttributeMap } from "quill-delta";
import { normalize } from "./line_types.js";

const MAX_RECENT = 200;

export const newId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// How to work with the changes to a text document. Designs have their own, see design/change.js.
const textType = {
  read: (ops) => new Delta(ops),
  write: ({ ops }) => ops,
  compose: (first, second) => first.compose(second),
  transform: (done, change, cameFirst) => done.transform(change, cameFirst),
};

// Keeps a local document in step with the server, without knowing about the page.
// One edit is on its way to the server at a time. Later edits wait in `buffer`.
export class Sync {
  // `send` returns false when there's no connection. `unsent` is what `unsent` returned
  // for a tab that was closed.
  constructor({ type = textType, revision, author, send, apply, onSaved = () => {}, unsent = {} }) {
    Object.assign(this, { type, revision, author, sendOperation: send, apply, onSaved });
    this.pending = unsent.pending ? type.read(unsent.pending) : null;
    this.pendingId = unsent.pendingId ?? null; // The server echoes this id, so we recognize our own edit
    this.sent = Boolean(unsent.pending); // Maybe. We can't know that for a closed tab
    this.buffer = unsent.buffer ? type.read(unsent.buffer) : null;
    this.waiting = new Map(); // Operations received ahead of the next revision
    this.recent = []; // Latest operations, for positions sent before them
  }

  get saved() {
    return !this.pending;
  }

  get unsent() {
    const { type, pending, pendingId, buffer } = this;
    return { pending: pending && type.write(pending), pendingId, buffer: buffer && type.write(buffer) };
  }

  // A change that was already made to the local document.
  add(change) {
    const { compose } = this.type;
    // What was never sent can still change, which keeps text typed offline in one piece.
    if (this.pending && !this.sent) this.pending = compose(this.pending, change);
    else if (this.pending) this.buffer = this.buffer ? compose(this.buffer, change) : change;
    else this.setPending(change);
  }

  // The same for text, which was `before` until this edit.
  // Returns what the document still needs to be the same as what's sent.
  edit(change, before) {
    const tidied = tidy(change, before);
    const delta = normalize(tidied);
    this.add(delta);
    return tidied === change ? new Delta() : replaceHalves(before.compose(change));
  }

  // Also call this after reconnecting. The server ignores edits it already has.
  resend() {
    if (!this.pending) return;
    const { pending: delta, revision, pendingId: id } = this;
    if (this.sendOperation({ delta, revision, id }) !== false) this.sent = true;
  }

  receive(operation) {
    if (operation.revision <= this.revision) return;
    this.waiting.set(operation.revision, operation);

    let next;
    while ((next = this.waiting.get(this.revision + 1))) {
      this.waiting.delete(next.revision);
      this.advance(next);
    }
  }

  // Where a range that someone had at `revision` is in the local document now.
  // Returns undefined when that can't be known (yet).
  locate(range, revision, move = transformRange) {
    if (revision > this.revision) return undefined;
    const missed = this.recent.filter((operation) => operation.revision > revision);
    if (missed.length < this.revision - revision) return undefined;

    return [...missed.map(({ delta }) => new Delta(delta)), this.pending, this.buffer]
      .filter(Boolean)
      .reduce((moved, delta) => move(moved, delta), range);
  }

  setPending(delta) {
    this.pending = delta;
    this.pendingId = delta && `${this.author}-${newId()}`;
    this.sent = false;
    this.resend();
  }

  advance(operation) {
    this.revision = operation.revision;
    this.recent.push(operation);
    if (this.recent.length > MAX_RECENT) this.recent.shift();

    if (operation.id && operation.id === this.pendingId) {
      const next = this.buffer;
      this.buffer = null;
      this.setPending(next);
      this.onSaved();
      return;
    }

    // The same two edits, each as it is after the other. The server's edit came first.
    const { read, transform } = this.type;
    const pass = (local, remote) => [transform(remote, local, true), transform(local, remote, false)];
    let remote = read(operation.delta);
    if (this.pending) [this.pending, remote] = pass(this.pending, remote);
    if (this.buffer) [this.buffer, remote] = pass(this.buffer, remote);
    this.apply(remote, operation.id?.split("-")[0]);
  }
}

const textOf = ({ ops }) =>
  ops.map(({ insert }) => (typeof insert === "string" ? insert : "\0")).join("");
// Half an emoji that's all alone can't be saved.
const wellFormed = (op) =>
  typeof op.insert === "string" ? { ...op, insert: op.insert.toWellFormed() } : op;
// The edit that does the same to a document. Comparing texts with such halves can go on forever.
const replaceHalves = (document) =>
  document.reduce((edit, { insert, attributes }) => {
    if (typeof insert !== "string") return edit.retain(1);
    return insert
      .split(/(\p{Surrogate})/u)
      .reduce((edit, text, i) => (i % 2 ? edit.insert("\ufffd", attributes).delete(1) : edit.retain(text.length)), edit);
  }, new Delta()).chop();

// Whether a change splits an emoji, which is two characters to JavaScript, or replaces
// the line break that every document ends with. If people could do that, two edits that
// are fine by themselves could leave no line break at all.
const isAwkward = (change, before) => {
  const text = textOf(before);
  let position = 0;
  return change.ops.some((op) => {
    if (op.insert && op.insert !== wellFormed(op).insert) return true;
    position += op.retain ?? op.delete ?? 0;
    if (!op.retain && position >= text.length) return true;
    return /^[\ud800-\udbff][\udc00-\udfff]/.test(text.slice(position - 1, position + 1));
  });
};

// Quill makes awkward edits sometimes. Describe those in another way with the same result.
export const tidy = (change, before) => {
  if (!isAwkward(change, before)) return change;
  const after = new Delta(before.compose(change).ops.map(wellFormed));
  const newEnd = after.length() - 1;
  const lineChange = AttributeMap.diff(before.ops.at(-1).attributes, after.ops.at(-1).attributes);
  return before
    .slice(0, before.length() - 1)
    .diff(after.slice(0, newEnd))
    .compose(new Delta().retain(newEnd).retain(1, lineChange));
};

// For text that something is about: what's typed right before or after it isn't part of it.
export const transformAnchor = (range, delta) => {
  const start = delta.transformPosition(range.index, false);
  const end = delta.transformPosition(range.index + range.length, true);
  return { index: start, length: Math.max(end - start, 0) };
};

export const transformRange = (range, delta, movesWithInsert = false) => {
  const start = delta.transformPosition(range.index, !movesWithInsert);
  const end = delta.transformPosition(range.index + range.length, !movesWithInsert);
  return { index: start, length: end - start };
};
