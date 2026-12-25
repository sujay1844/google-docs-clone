import assert from "node:assert/strict";
import { test } from "node:test";
import Delta from "quill-delta";
import { Timeline, placeOf } from "./timeline.js";

const minute = (n) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const operation = (delta, author, at = 0, user_id = null) => ({ delta, author, user_id, at: minute(at) });

test("shows every version, with who wrote what", () => {
  const timeline = new Timeline({ ops: [{ insert: "base\n" }] }, [
    operation({ ops: [{ insert: "ann " }] }, "Ann"),
    operation({ ops: [{ retain: 2 }, { insert: "BOB" }] }, "Bob"),
    operation({ ops: [{ delete: 1 }] }, "Ann"),
  ]);
  assert.deepEqual(timeline.authors, ["Ann", "Bob"]);
  assert.deepEqual(timeline.at(0).ops, [{ insert: "base\n" }]);
  assert.deepEqual(timeline.at(3).ops, [
    { insert: "n", attributes: { author: "0" } },
    { insert: "BOB", attributes: { author: "1" } },
    { insert: "n ", attributes: { author: "0" } },
    { insert: "base\n" },
  ]);
});

test("jumping around gives the same as playing in order", () => {
  const operations = Array.from({ length: 300 }, (_, i) => operation({ ops: [{ insert: String(i % 10) }] }, "Ann"));
  const text = (delta) => delta.ops.map((op) => op.insert).join("");
  const timeline = new Timeline({ ops: [{ insert: "\n" }] }, operations);
  const expected = (n) => `${operations.slice(0, n).map((_, i) => i % 10).reverse().join("")}\n`;
  for (const n of [300, 5, 64, 128, 127, 0, 299]) assert.equal(text(timeline.at(n)), expected(n));
});

test("people with the same name are told apart by their account", () => {
  const edit = { ops: [{ insert: "x" }] };
  const { authors } = new Timeline({ ops: [] }, [
    operation(edit, "Ann", 0, 1),
    operation(edit, "Ann", 0, 2),
    operation(edit, "Annie", 0, 1),
    operation(edit, "Ann"),
  ]);
  assert.equal(authors.length, 3);
});

test("groups edits that were made around the same time", () => {
  const edit = { ops: [{ insert: "x" }] };
  const timeline = new Timeline({ ops: [] }, [
    operation(edit, "Ann", 0),
    operation(edit, "Bob", 29),
    operation(edit, "Ann", 58),
    operation(edit, "Ann", 88),
  ]);
  const sessions = timeline.sessions().map(({ start, end, authors }) => [start, end, [...authors]]);
  assert.deepEqual(sessions, [[0, 3, [0, 1]], [3, 4, [0]]]);
});

test("a big deletion starts a new group, so that the text before it is easy to go back to", () => {
  const timeline = new Timeline({ ops: [{ insert: "\n" }] }, [
    operation({ ops: [{ insert: "A long story about a dog" }] }, "Ann"),
    operation({ ops: [{ delete: 1 }] }, "Ann"),
    operation({ ops: [{ insert: "o" }, { delete: 23 }] }, "Ann"),
    operation({ ops: [{ retain: 1 }, { insert: "ops" }] }, "Ann"),
  ]);
  assert.deepEqual(timeline.sessions().map(({ start, end, isLoss }) => [start, end, isLoss]), [[0, 2, false], [2, 4, true]]);
});

test("finds where an edit was made", () => {
  assert.equal(placeOf(new Delta().retain(3).insert("abc")), 6);
  assert.equal(placeOf(new Delta().retain(3).delete(2)), 3);
  assert.equal(placeOf(new Delta().insert("a").retain(4, { bold: true })), 5);
});
