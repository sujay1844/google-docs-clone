import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "./design/change.js";
import * as edits from "./design/edits.js";
import { rect, resize, slotAt, snap } from "./design/geometry.js";
import { Store } from "./design/store.js";
import { layoutOf } from "./design/style.js";
import { buildTree } from "./design/tree.js";

const frame = (values) => ({ type: "frame", order: "V", w: 100, h: 100, ...values });
const box = (values) => ({ type: "rect", order: "V", w: 10, h: 10, ...values });

// Where layers are without a browser, as long as no frame has a layout.
const rectOfIn = (tree) => {
  const rectOf = (id) => {
    const { layer, parent } = tree.nodes.get(id);
    const outer = parent ? rectOf(parent.id) : rect(0, 0, 0, 0);
    const size = (length, start, end, { pin = "start", at = 0, other = 0, size }) => {
      if (pin === "both") return [start + at, end - other];
      if (pin === "center") return [(start + end) / 2 + at - size / 2, (start + end) / 2 + at + size / 2];
      return pin === "end" ? [end - at - size, end - at] : [start + at, start + at + size];
    };
    const [left, right] = size(0, outer.left, outer.right, { pin: layer.px, at: layer.x, other: layer.x2, size: layer.w });
    const [top, bottom] = size(0, outer.top, outer.bottom, { pin: layer.py, at: layer.y, other: layer.y2, size: layer.h });
    return { left, top, right, bottom };
  };
  return rectOf;
};
const setUp = (design) => {
  const tree = buildTree(design);
  return { tree, node: (id) => tree.nodes.get(id), rectOf: rectOfIn(tree) };
};

test("layers stay in their place when they get another parent, pin or frame around them", () => {
  const design = {
    page: frame({ w: 1000, h: 800 }),
    card: frame({ parent: "page", x: 100, y: 50, w: 300, h: 200 }),
    a: box({ parent: "card", x: 10, y: 20 }),
    b: box({ parent: "card", x: 5, y: 5, px: "end", py: "center" }),
    c: box({ parent: "card", x: 30, x2: 40, y: 1, y2: 2, px: "both", py: "both" }),
  };
  const { tree, node, rectOf } = setUp(design);
  const nodes = ["a", "b", "c"].map(node);
  const places = nodes.map(({ id }) => rectOf(id));
  const isSame = (change) => {
    const after = setUp(apply(design, change));
    nodes.forEach(({ id }, i) => assert.deepEqual(after.rectOf(id), places[i], id));
    return after;
  };

  assert.equal(isSame(edits.moveTo(tree, nodes, places, null, null)).node("a").parent, null);
  assert.equal(isSame(edits.moveTo(tree, nodes, places, node("page"), rectOf("page"))).node("c").parent.id, "page");
  isSame(edits.moveTo(tree, nodes, places, node("card"), rectOf("card")));
  const grouped = edits.group(tree, nodes, rectOf);
  assert.equal(isSame(grouped.change).node("a").parent.id, grouped.id);
  assert.equal(isSame(edits.ungroup(tree, [node("card")], rectOf).change).node("card"), undefined);
  for (const id of ["a", "b", "c"])
    for (const axis of ["x", "y"])
      for (const side of ["start", "center", "end", "both"]) isSame(edits.pin(node(id), axis, side, rectOf));
});

test("a layout keeps layers in the order they were in, and going back keeps their place", () => {
  const design = {
    card: frame({ w: 300, h: 200 }),
    a: box({ parent: "card", order: "C", x: 20, y: 10 }),
    b: box({ parent: "card", order: "B", x: 20, y: 40 }),
    c: box({ parent: "card", order: "A", x: 20, y: 70 }),
  };
  const { node, rectOf } = setUp(design);
  const column = apply(design, edits.setLayout(node("card"), "column", rectOf));
  assert.deepEqual(buildTree(column).roots[0].children.map(({ id }) => id), ["a", "b", "c"]);
  const { gap, padX, padY } = column.card;
  assert.deepEqual({ gap, padX, padY }, { gap: 20, padX: 20, padY: 10 });
  assert.equal(column.a.x, undefined);

  const back = edits.setLayout(buildTree(column).nodes.get("card"), "free", rectOf);
  const free = setUp(apply(column, back));
  assert.equal(layoutOf(free.node("card").layer), "free");
  for (const id of ["a", "b", "c"]) assert.deepEqual(free.rectOf(id), rectOf(id));
});

test("lines layers up with their frame, or with each other", () => {
  const design = { card: frame({}), a: box({ parent: "card", x: 5 }), b: box({ parent: "card", x: 30, w: 20 }), c: box({ parent: "card", x: 80 }) };
  const { node, rectOf } = setUp(design);
  const x = (change, id) => apply(design, change)[id].x;
  assert.equal(x(edits.align([node("a")], "x", "center", rectOf), "a"), 45);
  assert.equal(x(edits.align([node("a"), node("b")], "x", "end", rectOf), "a"), 40);
  assert.equal(x(edits.distribute(["a", "c", "b"].map(node), "x", rectOf), "b"), 38);
});

test("copies have their own layers, and copies of a part stay the same as the part", () => {
  const design = {
    page: frame({}),
    part: frame({ parent: "page", part: true, name: "Button" }),
    label: { type: "text", order: "V", parent: "part", text: "Buy" },
  };
  const { tree, node } = setUp(design);
  const page = edits.duplicate(design, tree, [node("page")]);
  const copied = apply(design, page.change);
  const [instance] = buildTree(copied).nodes.get(page.ids[0]).children;
  assert.equal(instance.of, "part");
  assert.equal(instance.children[0].layer.text, "Buy");

  const renamed = apply(copied, { label: { text: [{ insert: "Don't " }] } });
  assert.equal(buildTree(renamed).nodes.get(instance.id).children[0].layer.text, "Don't Buy");

  // In another design there's no such part.
  const other = edits.insert({}, [edits.toCopy(node("part"), tree)], undefined, ["V"]);
  const [pasted] = buildTree(apply({}, other.change)).roots;
  assert.equal(pasted.of, null);
  assert.equal(pasted.children[0].layer.text, "Buy");
});

test("an instance keeps what's different about it, also when its part goes away", () => {
  const design = {
    part: frame({ part: true, fill: "#ff0000" }),
    label: { type: "text", order: "V", parent: "part", text: "Buy" },
    icon: box({ parent: "part", order: "W" }),
    outer: frame({ part: true, order: "W" }),
    inner: { type: "instance", order: "V", parent: "outer", of: "part" },
    one: { type: "instance", order: "X", of: "outer", x: 7 },
  };
  const { tree, node } = setUp(design);
  const change = edits.setValues(node("one/inner/label"), { text: "Sell" });
  assert.deepEqual(change, { one: { set: { "over:inner/label:text": "Sell" } } });
  const changed = apply(design, change);
  const hidden = apply(changed, edits.setValues(buildTree(changed).nodes.get("one/inner/icon"), { hidden: true }));

  const { nodes } = buildTree(hidden);
  assert.equal(nodes.get("one/inner/label").layer.text, "Sell");
  assert.equal(nodes.get("inner/label").layer.text, "Buy");
  assert.equal(nodes.get("one/inner").layer.fill, "#ff0000");
  assert.equal(nodes.get("one/inner/icon").layer.hidden, true);

  const without = apply(hidden, edits.remove(hidden, buildTree(hidden), ["part", "outer"].map((id) => nodes.get(id))));
  const [left, ...others] = buildTree(without).roots;
  assert.equal(others.length, 0);
  assert.equal(left.id, "one");
  assert.equal(left.layer.x, 7);
  assert.deepEqual(Object.values(without).filter(({ type }) => type === "instance"), []);
  assert.equal(left.children[0].children[0].layer.text, "Sell");
  assert.equal(left.children[0].children[1].layer.hidden, true);
  assert.equal(tree.roots.length, 3);
});

test("a part can't be put in itself", () => {
  const design = {
    a: frame({ part: true }),
    b: frame({ part: true }),
    inside: { type: "instance", order: "V", parent: "b", of: "a" },
    page: frame({}),
  };
  const { tree, node } = setUp(design);
  assert.equal(edits.wouldLoop(tree, "a", node("a")), true);
  assert.equal(edits.wouldLoop(tree, "b", node("a")), true);
  assert.equal(edits.wouldLoop(tree, "a", node("b")), false);
  assert.equal(edits.wouldLoop(tree, "a", node("page")), false);
});

test("moves layers in front of and behind others", () => {
  const design = { page: frame({}), ...Object.fromEntries(["a", "b", "c", "d"].map((id, i) => [id, box({ parent: "page", order: "ABCD"[i] })])) };
  const { tree, node } = setUp(design);
  const order = (ids, where) =>
    buildTree(apply(design, edits.restack(tree, ids.map(node), where))).roots[0].children.map(({ id }) => id).join("");
  assert.equal(order(["a"], "front"), "bcda");
  assert.equal(order(["d"], "back"), "dabc");
  assert.equal(order(["b"], "forward"), "acbd");
  assert.equal(order(["c"], "backward"), "acbd");
  assert.equal(order(["a", "c"], "forward"), "bdac");
  assert.equal(order(["d"], "forward"), "abcd");
});

test("snaps to edges and centers that are close", () => {
  const other = rect(100, 100, 50, 50);
  assert.deepEqual(snap(rect(97, 300, 14, 10), [other], 5).x, 3);
  assert.deepEqual(snap(rect(118, 300, 10, 10), [other], 5), {
    x: 2, y: 0, guides: [{ axis: "x", at: 125, from: 100, to: 310 }],
  });
  assert.deepEqual(snap(rect(80, 300, 10, 10), [other], 5), { x: 0, y: 0, guides: [] });
});

test("resizes from every side", () => {
  const start = rect(0, 0, 100, 50);
  assert.deepEqual(resize(start, "se", 10, 20), rect(0, 0, 110, 70));
  assert.deepEqual(resize(start, "nw", 10, 20), rect(10, 20, 90, 30));
  assert.deepEqual(resize(start, "e", 10, 20), rect(0, 0, 110, 50));
  // Past the other side, it's turned over.
  assert.deepEqual(resize(start, "e", -150, 0), rect(-50, 0, 50, 50));
  assert.deepEqual(resize(start, "nw", 130, 70), rect(100, 50, 30, 20));
  assert.deepEqual(resize(start, "se", 100, 0, { keepRatio: true }), rect(0, 0, 200, 100));
  assert.deepEqual(resize(start, "nw", -100, 0, { keepRatio: true }), rect(-100, -50, 200, 100));
  assert.deepEqual(resize(start, "e", 10, 0, { fromCenter: true }), rect(-10, 0, 120, 50));
  assert.deepEqual(resize(start, "e", 100, 0, { keepRatio: true }), rect(0, -25, 200, 100));
});

test("finds the place in a layout that's closest to the pointer", () => {
  const row = [rect(0, 0, 10, 10), rect(20, 0, 10, 10), rect(0, 20, 10, 10)];
  assert.equal(slotAt({ x: 0, y: 5 }, row, "grid"), 0);
  assert.equal(slotAt({ x: 15, y: 5 }, row, "grid"), 1);
  assert.equal(slotAt({ x: 50, y: 5 }, row, "grid"), 2);
  assert.equal(slotAt({ x: 50, y: 25 }, row, "grid"), 3);
  assert.equal(slotAt({ x: 0, y: 14 }, [rect(0, 0, 10, 10), rect(0, 20, 10, 10)], "column"), 1);
  assert.equal(slotAt({ x: 0, y: 0 }, [], "row"), 0);
});

test("undo is about someone's own changes, whatever others do in between", () => {
  const sent = [];
  const store = new Store({ onCommit: (change) => sent.push(change), now: () => 0 });
  store.load({ a: box({ x: 0, fill: "#000000" }), t: { type: "text", order: "V", text: "Hello" } });

  store.commit({ a: { set: { x: 5, fill: "#ff0000" } } });
  store.commit({ t: { text: [{ retain: 5 }, { insert: " you" }] } });
  store.receive({ a: { set: { fill: "#0000ff" } }, t: { text: [{ insert: "Oh. " }] } });
  assert.equal(store.undo(), true);
  assert.equal(store.design.t.text, "Oh. Hello");
  store.undo();
  assert.deepEqual([store.design.a.x, store.design.a.fill], [0, "#0000ff"]);
  assert.equal(store.undo(), false);
  store.redo();
  store.redo();
  assert.deepEqual([store.design.a.x, store.design.a.fill, store.design.t.text], [5, "#0000ff", "Oh. Hello you"]);
  assert.equal(store.redo(), false);
  assert.equal(sent.length, 6);
});

test("typing is undone in pieces, and a text that stayed empty leaves nothing to undo", () => {
  let time = 0;
  const store = new Store({ now: () => time });
  const type = (index, text, options) => store.commit({ t: { text: [{ retain: index }, { insert: text }].slice(index ? 0 : 1) } }, options);
  store.load({});
  store.commit({ t: { new: { type: "text", order: "V", text: "" } } }, { group: "t" });
  time = 5000;
  type(0, "a", { group: "t", joins: true });
  type(1, "b", { group: "t" });
  time = 10_000;
  type(2, "c", { group: "t" });
  store.undo();
  assert.equal(store.design.t.text, "ab");
  store.undo();
  assert.deepEqual(store.design, {});

  store.redo();
  store.redo();
  assert.equal(store.design.t.text, "abc");
  store.load({});
  store.undos = [];
  store.commit({ t: { new: { type: "text", order: "V", text: "" } } }, { group: "t" });
  store.commit({ t: { del: true } }, { group: "t", joins: true });
  assert.equal(store.undos.length, 0);
});

test("nothing is sent when nothing changed", () => {
  const sent = [];
  const store = new Store({ onCommit: (change) => sent.push(change) });
  store.load({ a: box({ x: 1 }) });
  store.commit({ a: { set: { x: 1, fill: null } }, gone: { set: { x: 1 } } });
  assert.deepEqual([sent, store.undos], [[], []]);
});

test("copies of parts in parts don't grow without end", () => {
  const design = { page: frame({}) };
  for (let i = 0; i < 40; i++) {
    design[`p${i}`] = frame({ part: true });
    for (const side of ["l", "r"]) design[`${side}${i}`] = { type: "instance", order: "V", parent: `p${i}`, of: `p${i + 1}` };
  }
  const { nodes } = buildTree(design);
  assert.ok(nodes.size < 10_200);
  assert.ok(Object.keys(design).every((id) => nodes.has(id)));
});

test("a layer whose frame was deleted by someone else goes to the canvas", () => {
  const design = { page: frame({}), a: box({ parent: "gone", x: 5 }), b: box({ parent: "a" }) };
  assert.deepEqual(buildTree(design).roots.map(({ id }) => id), ["a", "b", "page"]);
  // Long chains of frames are no problem either.
  const chain = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`f${i}`, frame({ parent: `f${i + 1}` })]));
  assert.equal(buildTree(chain).roots[0].id, "f4999");
});

test("a copy can go without what its part has", () => {
  const design = {
    part: frame({ part: true, layout: "row", sw: "hug", radius: 8, shadow: "small", fill: "#ff0000" }),
    label: { type: "text", order: "V", parent: "part", text: "Buy", link: "https://example.com", color: "#ffffff" },
    icon: { type: "image", order: "W", parent: "part", alt: "Cart" },
    copy: { type: "instance", order: "X", of: "part" },
  };
  const { node } = setUp(design);
  const values = { sw: null, w: 300, radius: null, shadow: null, fill: null };
  const change = [edits.setValues(node("copy"), values), edits.setValues(node("copy/label"), { link: null, color: null }), edits.setValues(node("copy/icon"), { alt: null })];
  const changed = change.reduce(apply, design);
  const { nodes } = buildTree(changed);
  for (const key of ["sw", "radius", "shadow", "fill"]) assert.equal(nodes.get("copy").layer[key], undefined, key);
  assert.equal(nodes.get("copy").layer.w, 300);
  assert.deepEqual([nodes.get("copy/label").layer.link, nodes.get("copy/label").layer.color, nodes.get("copy/icon").layer.alt], [undefined, undefined, ""]);
  assert.equal(nodes.get("part").layer.radius, 8);
  assert.deepEqual(edits.differences(changed.copy).sort(), ["fill", "over:icon:alt", "over:label:color", "over:label:link", "radius", "shadow"]);
});
