import assert from "node:assert/strict";
import { test } from "node:test";
import Delta from "quill-delta";
import { apply, compose, invert, textChange, transform } from "./design/change.js";
import { placeBetween, placesBetween } from "./design/order.js";
import { randomChange, randomDesign, randomFrom } from "../../test/fixtures/design_changes.mjs";

const random = randomFrom(20261225);
const examples = Array.from({ length: 3000 }, () => {
  const design = randomDesign(random);
  return { design, a: randomChange(random, design), b: randomChange(random, design) };
});

test("everyone ends up with the same design, whoever's change comes first", () => {
  for (const { design, a, b } of examples)
    assert.deepEqual(
      apply(apply(design, a), transform(a, b, true)),
      apply(apply(design, b), transform(b, a, false)),
    );
});

test("combining changes is the same as making them one by one", () => {
  for (const { design, a } of examples) {
    const next = randomChange(random, apply(design, a));
    assert.deepEqual(apply(design, compose(a, next)), apply(apply(design, a), next));
  }
});

test("undoing a change gives back the design from before", () => {
  for (const { design, a } of examples)
    assert.deepEqual(apply(apply(design, a), invert(a, design)), design);
});

test("two people can change different things about a layer at once", () => {
  const design = { a: { type: "text", x: 0, text: "Hello" } };
  const first = { a: { set: { x: 5, color: "#ff0000" }, text: [{ retain: 5 }, { insert: "!" }] } };
  const second = { a: { set: { y: 7, color: "#0000ff" }, text: [{ insert: "Oh. " }] } };
  assert.deepEqual(apply(apply(design, first), transform(first, second, true)), {
    a: { type: "text", x: 5, y: 7, color: "#0000ff", text: "Oh. Hello!" },
  });
});

test("the change between two texts is small and keeps emoji whole", () => {
  const result = (before, ops) => new Delta().insert(before).compose(new Delta(ops)).ops.map((op) => op.insert).join("");
  for (const [before, after] of [["", "a"], ["a", ""], ["aaa", "aa"], ["ab", "aXb"], ["👍", "👎"], ["x👍👍", "x👍"], ["👍a", "👎a"], ["", ""]]) {
    const ops = textChange(before, after);
    assert.equal(result(before, ops), after);
    for (const op of ops) assert.ok(!op.insert || op.insert.isWellFormed());
  }
  assert.deepEqual(textChange("Hello there", "Hello, there"), [{ retain: 5 }, { insert: "," }]);
});

test("there is always room between two places", () => {
  let [low, high] = [placeBetween(), null];
  for (let i = 0; i < 300; i++) {
    const place = placeBetween(low, high);
    assert.ok(place > low && (high === null || place < high), `${low} < ${place} < ${high}`);
    if (random() < 0.5) low = place;
    else high = place;
  }
  let first = placeBetween();
  for (let i = 0; i < 100; i++) {
    const place = placeBetween(null, first);
    assert.ok(place < first);
    first = place;
  }
  // The server doesn't take places of more than 1000 characters.
  let [start, end] = [placeBetween(), placeBetween()];
  let below = placeBetween(start, null);
  for (let i = 0; i < 5000; i++) {
    const [before, after] = [placeBetween(null, start), placeBetween(end)];
    assert.ok(before < start && after > end);
    [start, end] = [before, after];
  }
  assert.ok(start.length < 300 && end.length < 300);
  for (let i = 0; i < 1000; i++) below = placeBetween(start, below);
  assert.ok(below.length < 700);
  const many = placesBetween(null, null, 5000);
  assert.deepEqual(many, [...new Set(many)].sort());
  assert.ok(Math.max(...many.map((place) => place.length)) < 20);
  const places = placesBetween("A", "B", 20);
  assert.deepEqual(places, [...places].sort());
  assert.ok(places[0] > "A" && places.at(-1) < "B");
});
