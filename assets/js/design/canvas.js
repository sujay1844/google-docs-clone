import { rect, union } from "./geometry.js";
import { LayerView } from "./layer_view.js";
import { Overlay } from "./overlay.js";
import { Stage } from "./stage.js";
import { Store } from "./store.js";
import { canMove, nameOf } from "./edits.js";

const HANDLES = ["n", "e", "s", "w", "nw", "ne", "se", "sw"]; // Corners are on top
const MIN_SIZE_FOR_EDGES = 24; // On the screen. There's no room for more than corners below that

const element = document.getElementById("stage");
export const store = new Store();
export const stage = new Stage(element, document.getElementById("world"));
export const view = new LayerView(stage.world, {
  rootStyle: ({ x = 0, y = 0 }) => `position:absolute;left:${x}px;top:${y}px`,
});
const overlay = new Overlay(document.getElementById("overlay"));

// What's going on that isn't part of the design
export const ui = {
  tool: "select",
  canEdit: false,
  hovered: null, // Id
  editing: null, // Id of the text that's being typed in
  isDragging: false,
  guides: [],
  slot: null, // Where a dragged layer goes in a layout, as a rectangle
  marquee: null,
};
const listeners = new Set();
export const watchUi = (listener) => listeners.add(listener);
export const setUi = (changes) => {
  if (Object.entries(changes).every(([key, value]) => ui[key] === value)) return;
  Object.assign(ui, changes);
  listeners.forEach((listener) => listener());
  redraw();
};

export const rectOf = (id) => stage.rectOf(view.elementOf(id));
// Hidden layers aren't on the page. This is about where they would be.
export const boxOf = (id) => {
  const box = rectOf(id);
  if (box) return box;
  const { layer, parent } = store.node(id);
  const { left, top } = parent ? boxOf(parent.id) : { left: 0, top: 0 };
  return rect(left + (layer.x ?? 0), top + (layer.y ?? 0), layer.w ?? 100, layer.h ?? 100);
};
export const rectOfAll = (nodes) => {
  const rects = nodes.map(({ id }) => rectOf(id)).filter(Boolean);
  return rects.length > 0 ? union(rects) : null;
};

/// Drawing

const extras = []; // Functions that give more to draw
export const drawExtra = (draw) => extras.push(draw);

const outline = (key, className, box, more) => ({ key, className, ...stage.rectToStage(box), ...more });

const labels = () =>
  store.tree.roots
    .filter(({ layer }) => layer.type === "frame" && !layer.hidden)
    .map((node) => {
      const box = rectOf(node.id);
      const { left, top, width } = stage.rectToStage(box);
      const isSelected = store.selection.includes(node.id);
      return {
        key: `label-${node.id}`,
        className: `root-label ${isSelected ? "selected" : ""} ${node.layer.part ? "part" : ""}`,
        left,
        top: top - 24,
        width: Math.max(width, 60),
        text: nameOf(node),
        data: { label: node.id },
      };
    });

export const canResize = (node) => ui.canEdit && canMove(node);

const handlesFor = (nodes) => {
  if (nodes.length === 0 || ui.isDragging || ui.tool !== "select" || !nodes.every(canResize)) return [];
  if (nodes.length === 1 && ui.editing) return [];
  const isText = nodes.length === 1 && nodes[0].layer.type === "text";
  return isText ? ["e", "w"] : HANDLES;
};

const drawHandles = (nodes, box) => {
  const { left, top, width, height } = stage.rectToStage(box);
  return handlesFor(nodes)
    .filter((side) => side.length === 2 || (side === "n" || side === "s" ? width : height) > MIN_SIZE_FOR_EDGES || handlesFor(nodes).length === 2)
    .map((side) => {
      const isCorner = side.length === 2;
      const x = side.includes("w") ? 0 : side.includes("e") ? width : isCorner ? 0 : null;
      const y = side.includes("n") ? 0 : side.includes("s") ? height : null;
      return {
        key: `handle-${side}`,
        className: `handle ${isCorner ? "corner" : "edge"} handle-${side}`,
        left: left + (x ?? 0),
        top: top + (y ?? 0),
        ...(x === null && { width }),
        ...(y === null && { height }),
        data: { handle: side },
      };
    });
};

const drawSelection = () => {
  const { selected } = store;
  const items = selected
    .map((node) => [node, rectOf(node.id)])
    .filter(([, box]) => box)
    .map(([node, box]) => outline(`selected-${node.id}`, `around selected ${node.instance || node.of || node.layer.part ? "part" : ""}`, box));
  const box = rectOfAll(selected);
  if (!box) return items;
  if (selected.length > 1) items.push(outline("bounds", "around bounds", box));
  if (ui.canEdit && !ui.editing) {
    const { left, top, width, height } = stage.rectToStage(box);
    const size = `${Math.round(box.right - box.left)} × ${Math.round(box.bottom - box.top)}`;
    items.push({ key: "size", className: "size-label", left: left + width / 2, top: top + height + 6, text: size });
  }
  return [...items, ...drawHandles(selected, box)];
};

const drawGuide = ({ axis, at, from, to }, i) => {
  const [start, end] = axis === "x" ? [{ x: at, y: from }, { x: at, y: to }] : [{ x: from, y: at }, { x: to, y: at }];
  const [a, b] = [stage.toStage(start), stage.toStage(end)];
  return { key: `guide-${i}`, className: "guide", left: a.x, top: a.y, width: Math.max(b.x - a.x, 1), height: Math.max(b.y - a.y, 1) };
};

const draw = () => {
  const { hovered, marquee, slot, guides } = ui;
  const hoveredBox = hovered && !store.selection.includes(hovered) && !ui.isDragging && rectOf(hovered);
  const { selection } = store;
  element.classList.toggle("has-selection", selection.length > 0);
  overlay.draw([
    ...labels(),
    ...(hoveredBox ? [outline("hovered", "around hovered", hoveredBox)] : []),
    ...drawSelection(),
    ...guides.map(drawGuide),
    ...(slot ? [outline("slot", "slot", slot)] : []),
    ...(marquee ? [outline("marquee", "marquee", marquee)] : []),
    ...extras.flatMap((extra) => extra()),
  ]);
};

let frame = null;
export const redraw = () => {
  frame ??= requestAnimationFrame(() => {
    frame = null;
    draw();
  });
};

store.watch(() => {
  view.render(store.tree.roots);
  redraw();
});
stage.watch(redraw);
// Text gets another size once its font is there.
document.fonts.addEventListener("loadingdone", redraw);
stage.world.addEventListener("load", redraw, true);
