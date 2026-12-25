// Writes what the browser makes of random edits, for delta_test.exs to compare with.
// Usage: node test/fixtures/quill_delta.mjs <number of cases> > test/fixtures/quill_delta.json
import Delta from "../../assets/node_modules/quill-delta/dist/Delta.js";
import { normalize } from "../../assets/js/line_types.js";

let seed = 1;
const random = (n) => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
};
const pick = (list) => list[random(list.length)];

const FORMATS = [["bold", true], ["italic", true], ["header", 1], ["header", 2], ["list", "bullet"], ["blockquote", true]];
const TEXTS = ["a", "bc", "def\n", "\n", "é", "😀", "x😀y", "漢字"];

const attributes = (removable) => {
  if (random(2)) return undefined;
  const chosen = Array.from({ length: 1 + random(2) }, () => pick(FORMATS));
  const result = Object.fromEntries(chosen.map(([key, value]) => [key, removable && random(3) === 0 ? null : value]));
  const types = ["header", "list", "blockquote"].filter((type) => result[type] != null);
  if (types.length > 1) delete result[types[0]];
  return result;
};
const insert = (delta) => delta.insert(random(8) ? pick(TEXTS) : { divider: true }, attributes(false));

const document = () => {
  const delta = new Delta();
  for (let i = random(6); i > 0; i--) insert(delta);
  return delta.insert("\n", attributes(false));
};

// Positions an edit can start or end at, which are never inside an emoji.
const boundaries = (doc) => {
  const result = [0];
  doc.ops.forEach(({ insert }) => {
    for (const char of typeof insert === "string" ? insert : "x") result.push(result.at(-1) + char.length);
  });
  return result.slice(0, -1);
};

const change = (doc) => {
  const delta = new Delta();
  const stops = boundaries(doc);
  let at = 0;
  for (let i = random(6); i > 0; i--) {
    const next = Math.min(at + 1 + random(3), stops.length - 1);
    const length = stops[next] - stops[at];
    const kind = random(3);
    if (kind === 0) insert(delta);
    else if (length > 0) {
      if (kind === 1) delta.retain(length, attributes(true));
      else delta.delete(length);
      at = next;
    }
  }
  return normalize(delta);
};

const cases = Array.from({ length: Number(process.argv[2]) }, () => {
  const doc = document();
  const a = change(doc);
  const b = change(doc);
  const applied = doc.compose(a);
  const next = change(applied);
  const index = random(12);
  return {
    doc, a, b, next, applied, index,
    composed: a.compose(next),
    first: a.transform(b, true),
    second: a.transform(b, false),
    inverted: a.invert(doc),
    position: a.transformPosition(index),
    sticky_position: a.transformPosition(index, true),
  };
});
process.stdout.write(JSON.stringify(cases));
