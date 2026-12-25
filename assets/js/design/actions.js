import { boxOf, rectOf, rectOfAll, setUi, stage, store, ui } from "./canvas.js";
import { compose } from "./change.js";
import * as edits from "./edits.js";
import { move } from "./geometry.js";
import { placeBetween } from "./order.js";
import { isFlow, layoutOf } from "./style.js";
import { buildTree, isPage } from "./tree.js";

const SMALL_SCREEN = 640;

// What people can do with what they selected, from menus, buttons and keys.

const own = () => edits.highest(store.selected).filter((node) => !node.instance);
const movable = () => own().filter(edits.canMove);
const inPages = () => movable().filter((node) => !isPage(node));
const commit = ({ change, ids, id }) => store.commit(change, { select: ids ?? [id] });

// The place on the page of layers that a layout has a place for changes with their order.
const isPlaced = (node) => !node.parent || !isFlow(layoutOf(node.parent.layer));

const nudge = (x, y) => {
  const nodes = movable();
  const placed = nodes.filter(isPlaced);
  if (placed.length === 0) {
    const inFlow = nodes.filter((node) => !isPlaced(node));
    const along = layoutOf(inFlow[0]?.parent.layer ?? {}) === "column" ? y : x;
    if (along !== 0) store.commit(edits.restack(store.tree, inFlow, along > 0 ? "forward" : "backward"));
    return;
  }
  const change = placed
    .map((node) => edits.setValues(node, edits.valuesAt(node.layer, move(boxOf(node.id), x, y), node.parent && boxOf(node.parent.id))))
    .reduce(compose, {});
  store.commit(change, { group: `nudge-${placed.map(({ id }) => id)}` });
};

const makePart = () => {
  const nodes = inPages();
  if (nodes.length === 0) return;
  const [node] = nodes;
  if (nodes.length === 1 && node.layer.type === "frame" && !node.of)
    return store.commit({ [node.id]: { set: { part: true } } });
  const name = nodes.length === 1 ? edits.nameOf(node) : "Part";
  commit(edits.group(store.tree, nodes, boxOf, { part: true, name }));
};

const isAt = ({ x, y }, { id }) => {
  const box = rectOf(id);
  return box && x > box.left && x < box.right && y > box.top && y < box.bottom;
};
const middleOf = ({ left, top, right, bottom }) => ({ x: (left + right) / 2, y: (top + bottom) / 2 });
const shared = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });

// What someone selected says where they want something new: in that frame, or next to it.
const parentFor = (copies) => {
  const [selected] = own();
  const parts = edits.partsIn(copies);
  const isPossible = (node) =>
    node && edits.canHold(node) && !parts.some((id) => edits.wouldLoop(store.tree, id, node));
  const { roots } = store.tree;
  const near = selected ? [selected, selected.parent] : [];
  return [...near, roots.find((node) => isAt(middleOf(stage.visible), node)), roots[0]].find(isPossible) ?? null;
};

// Only the values of a copied layer. There's nothing to fill without a layout, so then it
// gets the size that it had.
const layerOf = ({ dx: _, dy: __, copyOf: ___, isPage: ____, copiedWidth, copiedHeight, ...copy }, { isInFlow } = {}) => ({
  ...copy,
  ...(!isInFlow && copiedWidth && { sw: undefined, w: Math.round(copiedWidth) }),
  ...(!isInFlow && copiedHeight && { sh: undefined, h: Math.round(copiedHeight) }),
});

// Adds layers in the middle of what's visible of a frame. In a layout they come after what's
// selected, or at the end. `dx` and `dy` of a copy are from the first, and `size` is of all.
const addCopies = (copies, size, parent = parentFor(copies)) => {
  const siblings = parent?.children ?? store.tree.roots;
  const isInFlow = parent && isFlow(layoutOf(parent.layer));
  const plain = copies.map((copy) => ({
    ...layerOf(copy, { isInFlow }), x: undefined, y: undefined, x2: undefined, y2: undefined, px: undefined, py: undefined,
  }));
  if (isInFlow) {
    const index = siblings.findLastIndex((node) => store.selection.includes(node.id));
    commit(edits.insertAt(store.design, plain, parent, index < 0 ? siblings.length : index + 1));
  } else {
    const outer = parent && rectOf(parent.id);
    const visible = outer ? shared(outer, stage.visible) : stage.visible;
    const isShown = visible.left < visible.right && visible.top < visible.bottom;
    const { x, y } = middleOf(isShown ? visible : outer);
    const [left, top] = [x - size.w / 2 - (outer?.left ?? 0), y - size.h / 2 - (outer?.top ?? 0)].map(Math.round);
    const placed = plain.map((copy, i) => ({ ...copy, x: left + (copies[i].dx ?? 0), y: Math.max(top, outer ? 0 : -Infinity) + (copies[i].dy ?? 0) }));
    commit(edits.insertAt(store.design, placed, parent, siblings.length, siblings));
  }
  actions.reveal();
};

// Pages go next to the other pages. Something that's pasted while it's still selected goes
// next to the original, not in it.
const paste = (copies, size) => {
  const isPages = copies.every(({ type, w = 0, isPage }) => isPage && type === "frame" && w > 0);
  if (!isPages) return addCopies(copies, size, parentToPaste(copies));
  const right = Math.max(...store.tree.roots.map(({ id }) => rectOf(id)?.right ?? 0), 0);
  const placed = copies.map((copy) => ({ ...layerOf(copy), x: Math.round(right + 80 + (copy.dx ?? 0)), y: copy.dy ?? 0 }));
  commit(edits.insertAt(store.design, placed, null, store.tree.roots.length, store.tree.roots));
  actions.reveal();
};
const parentToPaste = (copies) => {
  const [selected] = own();
  const isOriginal = selected && copies.some(({ copyOf }) => copyOf === selected.id);
  if (isOriginal && selected.parent && edits.canHold(selected.parent)) return selected.parent;
  return parentFor(copies);
};

export const actions = {
  undo: () => store.undo() && actions.reveal(),
  redo: () => store.redo() && actions.reveal(),
  remove: () => {
    // Without the drags of others, or what they hold over a frame would go with it.
    const tree = buildTree(store.design);
    const nodes = store.selection.map((id) => tree.nodes.get(id)).filter((node) => node && !node.layer.locked);
    if (nodes.length === 0) return;
    const parent = edits.highest(nodes)[0].parent;
    store.commit(edits.remove(store.design, tree, nodes), { select: parent?.parent ? [parent.id] : [] });
  },
  duplicate: () => {
    const nodes = edits.inTreeOrder(store.tree, own());
    if (nodes.length === 0) return;
    const { change, ids } = edits.duplicate(store.design, store.tree, nodes);
    // Next to a page there's room. Elsewhere a copy is a little further, so that it's visible.
    const shifts = nodes.map((node, i) => {
      if (!isPlaced(node)) return {};
      const { x = 0, y = 0, px, py } = node.layer;
      if (!node.parent) return { [ids[i]]: { set: { x: x + (node.layer.type === "frame" ? Math.round(boxOf(node.id).right - boxOf(node.id).left) + 80 : 16) } } };
      return { [ids[i]]: { set: { x: x + (px === "end" ? -16 : 16), y: y + (py === "end" ? -16 : 16) } } };
    });
    store.commit([change, ...shifts].reduce(compose), { select: ids });
    actions.reveal();
  },
  selectAll: () => {
    const parent = store.selected[0]?.parent ?? store.selected[0];
    const nodes = parent && parent.children.length > 0 ? parent.children : store.tree.roots;
    store.select(nodes.filter(({ layer }) => !layer.locked && !layer.hidden).map(({ id }) => id));
  },
  selectNext: (step) => {
    const [node] = store.selected;
    const siblings = (node.parent?.children ?? store.tree.roots).filter(({ layer }) => !layer.hidden);
    const next = siblings.at((siblings.indexOf(node) + step) % siblings.length);
    if (next) store.select([next.id]);
    actions.reveal();
  },
  group: () => inPages().length > 0 && commit(edits.group(store.tree, inPages(), boxOf)),
  ungroup: () => {
    const frames = inPages().filter((node) => node.layer.type === "frame" && !node.of && !node.layer.part && node.children.length > 0);
    if (frames.length > 0) commit(edits.ungroup(store.tree, frames, boxOf));
  },
  forward: () => store.commit(edits.restack(store.tree, own(), "forward")),
  backward: () => store.commit(edits.restack(store.tree, own(), "backward")),
  toFront: () => store.commit(edits.restack(store.tree, own(), "front")),
  toBack: () => store.commit(edits.restack(store.tree, own(), "back")),
  nudge,
  align: (axis, side) => {
    const nodes = movable().filter(isPlaced);
    if (nodes.length > 0) store.commit(edits.align(nodes, axis, side, boxOf));
  },
  distribute: (axis) => {
    const nodes = movable().filter(isPlaced);
    if (nodes.length > 2) store.commit(edits.distribute(nodes, axis, boxOf));
  },
  setLayout: (node, layout) => store.commit(edits.setLayout(node, layout, boxOf)),
  pin: (nodes, axis, side) =>
    store.commit(nodes.filter((node) => node.parent && isPlaced(node)).map((node) => edits.pin(node, axis, side, boxOf)).reduce(compose, {})),
  makePart,
  detach: () => {
    const nodes = own().filter((node) => node.of);
    if (nodes.length > 0) store.commit(edits.detach(store.design, nodes));
  },
  // Makes an instance the same as its part again, except for its place and size.
  reset: (nodes) =>
    store.commit(
      nodes
        .map(({ id }) => ({ [id]: { set: Object.fromEntries(edits.differences(store.design[id]).map((key) => [key, null])) } }))
        .reduce(compose, {}),
    ),
  goToPart: (node) => {
    store.select([node.of]);
    actions.reveal();
  },
  usePart: (id) => {
    const box = boxOf(id);
    addCopies([edits.toCopy(store.node(id), store.tree)], { w: box.right - box.left, h: box.bottom - box.top });
  },
  addCopies,
  paste,
  addPage: () => {
    const { roots } = store.tree;
    const right = Math.max(...roots.map(({ id }) => rectOf(id)?.right ?? 0), -80);
    const names = roots.map(edits.nameOf);
    let number = 2;
    while (names.includes(`Page ${number}`)) number++;
    const id = edits.newId();
    const layer = {
      type: "frame", name: roots.length === 0 ? "Home" : `Page ${number}`, x: Math.round(right + 80), y: roots[0]?.layer.y ?? 0,
      w: 1280, h: 800, fill: "#ffffff", clip: true, stack: "tablet", order: placeBetween(roots.at(-1)?.layer.order),
    };
    store.commit({ [id]: { new: layer } }, { select: [id] });
    stage.fit(rectOf(id), stage.zoom);
  },
  toggle: (key) => {
    const nodes = store.selected.filter((node) => edits.canHave(node, key));
    const isOn = nodes.every(({ layer }) => layer[key]);
    store.commit(edits.setAll(nodes, { [key]: isOn ? (key === "hidden" ? false : null) : true }));
  },
  rename: (node, name) => store.commit({ [node.id]: { set: { name: name.trim().slice(0, 100).toWellFormed() || null } } }),
  showAll: () => {
    const box = rectOfAll(store.tree.roots);
    if (box) stage.fit(box);
  },
  // What someone sees first. A phone has no room for more than the start of a page.
  showStart: () => {
    const page = rectOfAll(store.tree.roots.slice(0, 1));
    if (!page || stage.box.width > SMALL_SCREEN) return actions.showAll();
    stage.fit({ ...page, bottom: Math.min(page.bottom, page.top + 1.4 * (page.right - page.left)) });
  },
  showSelected: () => {
    const box = rectOfAll(store.selected);
    if (box) stage.fit(box, 2);
  },
  reveal: () => {
    const box = rectOfAll(store.selected);
    if (box) stage.reveal(box);
  },
  setTool: (tool) => setUi({ tool }),
  canDo: () => ui.canEdit && store.selection.length > 0,
};
