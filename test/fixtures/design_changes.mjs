// Random designs and changes, for the tests in the browser's language and, through
// design_changes.json, for those in Elixir. To write that file again:
//   node test/fixtures/design_changes.mjs > test/fixtures/design_changes.json
import { pathToFileURL } from "node:url";

export const randomFrom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

const IDS = ["a", "b", "c", "d"];
const pick = (random, list) => list[Math.floor(random() * list.length)];
const number = (random) => Math.floor(random() * 5);
const word = (random) => pick(random, ["x", "yes", "é", "👍", "a\nb", "日本"]);
const color = (random) => pick(random, ["#ff0000", "#00ff00", "#0000ff"]);

const layer = (random) => ({
  type: "text",
  order: pick(random, ["A", "B", "C"]),
  x: number(random),
  y: number(random),
  ...(random() < 0.5 && { color: color(random) }),
  ...(random() < 0.5 && { parent: pick(random, IDS) }),
  text: Array.from({ length: number(random) }, () => word(random)).join(""),
});

export const randomDesign = (random) =>
  Object.fromEntries(IDS.filter(() => random() < 0.6).map((id) => [id, layer(random)]));

const textOps = (random, text) => {
  const ops = [];
  let left = [...text];
  while (left.length > 0) {
    const part = left.slice(0, 1 + number(random));
    left = left.slice(part.length);
    if (random() < 0.4) ops.push({ insert: word(random) });
    ops.push(random() < 0.4 ? { delete: part.join("").length } : { retain: part.join("").length });
  }
  if (random() < 0.4) ops.push({ insert: word(random) });
  return ops;
};

const entry = (random, existing) => {
  if (!existing) return { new: layer(random) };
  const kind = random();
  if (kind < 0.15) return { del: true };
  if (kind < 0.25) return { new: layer(random) };
  const set = {};
  if (random() < 0.5) set.x = number(random);
  if (random() < 0.5) set.y = number(random);
  if (random() < 0.5) set.color = random() < 0.3 ? null : color(random);
  const text = random() < 0.6 ? textOps(random, existing.text) : [];
  if (Object.keys(set).length === 0 && text.length === 0) set.x = 9;
  return { ...(Object.keys(set).length > 0 && { set }), ...(text.length > 0 && { text }) };
};

export const randomChange = (random, design) =>
  Object.fromEntries(
    IDS.filter(() => random() < 0.6).map((id) => [id, entry(random, design[id])]),
  );

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { apply, compose, invert, transform } = await import("../../assets/js/design/change.js");
  const random = randomFrom(42);
  const examples = Array.from({ length: 300 }, () => {
    const design = randomDesign(random);
    const [a, b] = [randomChange(random, design), randomChange(random, design)];
    const applied = apply(design, a);
    const next = randomChange(random, applied);
    return {
      design, a, b, next, applied,
      composed: compose(a, next),
      first: transform(a, b, true),
      second: transform(a, b, false),
      inverted: invert(a, design),
    };
  });
  console.log(`[\n${examples.map((example) => JSON.stringify(example)).join(",\n")}\n]`);
}
