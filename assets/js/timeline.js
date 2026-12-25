import Delta from "quill-delta";
import "./line_types.js";

const CHECKPOINT_EVERY = 64;
const SESSION_GAP_MS = 30 * 60 * 1000;

// How the versions of a document work. For designs, see design_history.js.
const documentType = {
  read: (base) => new Delta(base),
  // Text knows who wrote it, in its `author` format.
  readChange: (delta, author) =>
    new Delta(
      delta.ops.map((op) =>
        op.insert ? { ...op, attributes: { ...op.attributes, author: String(author) } } : op,
      ),
    ),
  apply: (document, delta) => document.compose(delta),
  compose: (a, b) => a.compose(b),
  size: (document) => document.length(),
  deleted: (delta) => delta.reduce((sum, op) => sum + (op.delete ?? 0), 0),
  growth: (delta) => delta.changeLength(),
  minLoss: 10, // How much has to be deleted at once for that to stand out
};

// Every version of a document.
export class Timeline {
  // `position` 0 is the document before the first operation.
  constructor(base, operations, type = documentType) {
    this.type = type;
    this.authors = [];
    const numbers = new Map();
    this.operations = operations.map(({ delta, author, user_id, at, revision }) => {
      const key = user_id ?? `name:${author}`;
      if (!numbers.has(key)) numbers.set(key, this.authors.push(author) - 1);
      const number = numbers.get(key);
      return { delta: type.readChange(delta, number), author: number, at: new Date(at), revision };
    });
    this.checkpoints = [type.read(base)];
  }

  get length() {
    return this.operations.length;
  }

  at(position) {
    const nearest = Math.floor(position / CHECKPOINT_EVERY);
    while (this.checkpoints.length <= nearest) {
      const start = (this.checkpoints.length - 1) * CHECKPOINT_EVERY;
      this.checkpoints.push(this.replay(this.checkpoints.at(-1), start, start + CHECKPOINT_EVERY));
    }
    return this.replay(this.checkpoints[nearest], nearest * CHECKPOINT_EVERY, position);
  }

  replay(document, from, to) {
    if (from === to) return document;
    const deltas = this.operations.slice(from, to).map(({ delta }) => delta);
    return this.type.apply(document, this.composeAll(deltas));
  }

  // Composing halves keeps the deltas small for as long as possible.
  composeAll(deltas) {
    if (deltas.length === 1) return deltas[0];
    const middle = deltas.length >> 1;
    return this.type.compose(this.composeAll(deltas.slice(0, middle)), this.composeAll(deltas.slice(middle)));
  }

  // Edits that were made around the same time, as { start, end, from, to, authors, isLoss }.
  // `end` is the position after the last one. Deleting a lot starts a new session, so that
  // the one before it ends with everything still there.
  sessions() {
    const sessions = [];
    const { type } = this;
    let size = type.size(this.checkpoints[0]);
    this.operations.forEach(({ delta, at, author }, i) => {
      const last = sessions.at(-1);
      const isLoss = type.deleted(delta) >= Math.max(type.minLoss, size / 3);
      size += type.growth(delta);
      if (last && at - last.to < SESSION_GAP_MS && !isLoss) {
        Object.assign(last, { end: i + 1, to: at });
        last.authors.add(author);
      } else sessions.push({ start: i, end: i + 1, from: at, to: at, authors: new Set([author]), isLoss });
    });
    return sessions;
  }
}

// Where an edit was made, as a position in the document after it.
export const placeOf = (delta) => {
  let index = 0;
  let place = 0;
  for (const op of delta.ops) {
    if (op.insert) index += typeof op.insert === "string" ? op.insert.length : 1;
    else if (op.retain) index += op.retain;
    if (op.insert || op.delete || op.attributes) place = index;
  }
  return place;
};
