import { actions } from "./actions.js";
import { boxOf, setUi, store, ui, view, watchUi } from "./canvas.js";
import { compose } from "./change.js";
import { h, icon } from "./dom.js";
import { canGoIn, canHold, canMove, highest, inTreeOrder, moveBetween, moveTo, nameOf, setValues } from "./edits.js";
import { onRename } from "./pointer.js";
import { isFlow, layoutOf } from "./style.js";
import { ancestors, isInside, isPage } from "./tree.js";

// The list of all layers. In a layout and for pages it has the order of the page. Without
// a layout, what's in front comes first.

const list = document.getElementById("layer-list");
const addPage = document.getElementById("add-page");
const ICONS = {
  page: "M6 3h12v18H6z",
  frame: "M7 3v18M17 3v18M3 7h18M3 17h18",
  row: "M4 5h5v14H4zM15 5h5v14h-5z",
  column: "M5 4h14v5H5zM5 15h14v5H5z",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  text: "M5 7V5h14v2M12 5v14M9 19h6",
  rect: "M4 6h16v12H4z",
  ellipse: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4",
  part: "m12 2 4 4-4 4-4-4zM6 8l4 4-4 4-4-4zM18 8l4 4-4 4-4-4zM12 14l4 4-4 4-4-4z",
  copy: "m12 3 9 9-9 9-9-9z",
};
const EYE = "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z";
const EYE_OFF = "M4 4l16 16M9.5 5.4A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6M6 7.5A17 17 0 0 0 2 12s4 7 10 7a10 10 0 0 0 4-.9";
const LOCK = "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3";
const UNLOCK = "M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2";

const open = new Set(); // Ids of layers that show what's in them
const rows = new Map(); // Node id -> { element, state }
let renaming = null;
let lastSelection = "";
let isFirst = true;

const inListOrder = (node) => (isFlow(layoutOf(node.layer)) ? node.children : node.children.toReversed());
const iconOf = (node) => {
  if (node.of) return ICONS.copy;
  if (node.layer.part) return ICONS.part;
  if (isPage(node)) return ICONS.page;
  const layout = layoutOf(node.layer);
  return ICONS[isFlow(layout) ? layout : node.layer.type];
};

const visibleRows = () => {
  const result = [];
  const add = (node) => {
    result.push(node);
    if (open.has(node.id)) inListOrder(node).forEach(add);
  };
  store.tree.roots.forEach(add);
  return result;
};

export const startRenaming = (id) => {
  const node = store.node(id);
  if (!node || node.instance || !ui.canEdit) return;
  renaming = id;
  document.getElementById("layers").classList.add("open"); // On a phone it's closed
  ancestors(node).forEach((parent) => open.add(parent.id));
  render();
  const input = rows.get(id)?.element.querySelector("input");
  input?.focus();
  input?.select();
};
onRename(startRenaming);

const iconButton = (label, path, isOn, onClick) =>
  h("button", {
    type: "button", title: label, tabIndex: -1, className: `row-button ${isOn ? "on" : ""}`, aria: { label },
    onClick: (event) => {
      event.stopPropagation();
      onClick();
    },
  }, icon(path));

const createRow = (node) => {
  const { id, layer } = node;
  const { hidden, locked } = layer;
  const hasChildren = node.children.length > 0;
  const input = renaming === id && h("input", { value: nameOf(node), maxLength: 100, aria: { label: "Name" } });
  if (input) {
    const finish = (isSaved) => {
      if (renaming !== id) return;
      renaming = null;
      if (isSaved && input.value !== nameOf(node)) actions.rename(node, input.value);
      render();
    };
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
  }
  const flip = (key) => store.commit(setValues(node, { [key]: layer[key] ? (key === "hidden" && node.instance ? false : null) : true }));
  return h("li", { role: "treeitem", className: "layer-row", data: { row: id }, tabIndex: -1 },
    h("button", {
      type: "button", tabIndex: -1, className: `row-toggle ${hasChildren ? "" : "invisible"}`, aria: { label: open.has(id) ? "Collapse" : "Expand" },
      onClick: (event) => {
        event.stopPropagation();
        if (!open.delete(id)) open.add(id);
        render();
      },
    }, icon("m9 6 6 6-6 6")),
    icon(iconOf(node)),
    input || h("span", { className: "truncate" }, nameOf(node)),
    ui.canEdit && !node.instance && iconButton(locked ? "Unlock" : "Lock", locked ? LOCK : UNLOCK, locked, () => flip("locked")),
    ui.canEdit && iconButton(hidden ? "Show" : "Hide", hidden ? EYE_OFF : EYE, hidden, () => flip("hidden")),
  );
};

const render = () => {
  const selection = store.selected.map(({ id, parent }) => `${parent?.id} ${id}`).join();
  // Shows where the selected layers are, also after they went somewhere else.
  if (selection !== lastSelection) {
    lastSelection = selection;
    store.selected.forEach((node) => ancestors(node).forEach(({ id }) => open.add(id)));
  }
  if (isFirst && store.tree.roots.length > 0) {
    isFirst = false;
    open.add(store.tree.roots[0].id);
  }
  const nodes = visibleRows();
  const selected = new Set(store.selection);
  const seen = new Set();
  nodes.forEach((node, i) => {
    const { id, layer } = node;
    seen.add(id);
    const state = JSON.stringify([nameOf(node), iconOf(node), node.children.length > 0, open.has(id), layer.hidden, layer.locked, renaming === id, ui.canEdit]);
    let row = rows.get(id);
    if (row?.state !== state) {
      const element = createRow(node);
      const isFocused = row?.element === document.activeElement;
      row?.element.replaceWith(element);
      if (isFocused) element.focus({ preventScroll: true });
      row = { element, state };
      rows.set(id, row);
    }
    const { element } = row;
    element.style.setProperty("--depth", node.depth);
    element.setAttribute("aria-level", node.depth + 1);
    element.setAttribute("aria-selected", String(selected.has(id)));
    if (node.children.length > 0) element.setAttribute("aria-expanded", String(open.has(id)));
    element.classList.toggle("is-hidden", Boolean(layer.hidden));
    element.classList.toggle("is-part", Boolean(node.of || layer.part || node.instance));
    element.tabIndex = selected.size > 0 ? (id === store.selection[0] ? 0 : -1) : i === 0 ? 0 : -1;
    if (list.children[i] !== element) list.insertBefore(element, list.children[i] ?? null);
  });
  for (const [id, { element }] of rows) {
    if (seen.has(id)) continue;
    element.remove();
    rows.delete(id);
  }
  addPage.hidden = !ui.canEdit;
};

/// Selecting and dragging in the list

const rowOf = (target) => target?.closest?.("[data-row]");
let anchor = null; // Where a selection with Shift starts
let press = null;
let drop = null;

const choose = (id, event) => {
  if (event.shiftKey && anchor) {
    const ids = visibleRows().map((node) => node.id);
    const [from, to] = [ids.indexOf(anchor), ids.indexOf(id)].sort((a, b) => a - b);
    if (from >= 0) return store.select(ids.slice(from, to + 1));
  }
  anchor = id;
  if (!event.metaKey && !event.ctrlKey) return store.select([id]);
  const { selection } = store;
  store.select(selection.includes(id) ? selection.filter((other) => other !== id) : [...selection, id]);
};

// Where the dragged layers go: before or after a row, or in the frame of that row.
const dropAt = (event, nodes) => {
  const row = rowOf(document.elementFromPoint(event.clientX, event.clientY));
  const target = row && store.node(row.dataset.row);
  if (!target || nodes.some((node) => node === target || isInside(target, node))) return null;
  const { top, height } = row.getBoundingClientRect();
  const part = (event.clientY - top) / height;
  const isRoot = !target.parent;
  const canGoIn = canHold(target);
  if (canGoIn && ((part > 0.25 && part < 0.75) || (isRoot && !nodes.every((node) => !node.parent)))) return { row, where: "in", parent: target, index: null };
  const { parent } = target;
  if (parent && !canHold(parent)) return null;
  const isAfter = part >= 0.5;
  const siblings = (parent?.children ?? store.tree.roots).filter((node) => !nodes.includes(node));
  // What's higher in the list is in front, unless there's a layout.
  const isReversed = parent && !isFlow(layoutOf(parent.layer));
  const index = siblings.indexOf(target) + (isAfter !== Boolean(isReversed) ? 1 : 0);
  return { row, where: isAfter ? "after" : "before", parent, index };
};

const finishDrop = (nodes, { parent, index }) => {
  const siblings = parent?.children ?? store.tree.roots;
  const at = index ?? siblings.filter((node) => !nodes.includes(node)).length;
  const boxesOf = (nodes) => nodes.map(({ id }) => boxOf(id));
  const ordered = moveBetween(nodes, boxesOf(nodes), { id: parent?.id, children: siblings }, at);
  if (parent && isFlow(layoutOf(parent.layer))) return store.commit(ordered);
  // Without a layout, layers that come from elsewhere stay where they are on the canvas.
  const moved = nodes.filter((node) => node.parent?.id !== parent?.id);
  const placed = moveTo(store.tree, moved, boxesOf(moved), parent, parent && boxOf(parent.id));
  const orders = Object.fromEntries(nodes.map(({ id }) => [id, { set: { order: ordered[id].set.order } }]));
  store.commit(compose(placed, orders));
};

const showDrop = (next) => {
  drop?.row.classList.remove("drop-in", "drop-before", "drop-after");
  next?.row.classList.add(`drop-${next.where}`);
  drop = next;
};

list.addEventListener("pointerdown", (event) => {
  const row = rowOf(event.target);
  if (!row || event.button !== 0 || event.target.closest("button, input")) return;
  const { row: id } = row.dataset;
  press = { id, event, isDragged: false, wasSelected: store.selection.includes(id) };
  if (!press.wasSelected || event.shiftKey || event.metaKey || event.ctrlKey) choose(id, event);
});
list.addEventListener("pointermove", (event) => {
  if (!press) {
    const row = rowOf(event.target);
    return setUi({ hovered: row && view.elementOf(row.dataset.row) ? row.dataset.row : null });
  }
  if (!ui.canEdit || event.pointerType === "touch") return;
  if (!press.isDragged && Math.abs(event.clientY - press.event.clientY) < 4) return;
  if (!press.isDragged) list.setPointerCapture(event.pointerId);
  press.isDragged = true;
  const nodes = inTreeOrder(store.tree, highest(store.selected)).filter(canMove);
  const next = nodes.length > 0 ? dropAt(event, nodes) : null;
  showDrop(next && canGoIn(store.tree, nodes, next.parent) ? next : null);
});
list.addEventListener("pointerup", (event) => {
  if (!press) return;
  const { id, isDragged, wasSelected } = press;
  press = null;
  const target = drop;
  showDrop(null);
  if (isDragged) {
    if (target) finishDrop(inTreeOrder(store.tree, highest(store.selected)).filter(canMove), target);
  } else {
    if (wasSelected && !event.shiftKey && !event.metaKey && !event.ctrlKey) choose(id, event);
    actions.reveal();
  }
});
list.addEventListener("pointercancel", () => {
  press = null;
  showDrop(null);
});
list.addEventListener("pointerleave", () => setUi({ hovered: null }));
list.addEventListener("dblclick", (event) => {
  const row = rowOf(event.target);
  if (row && !event.target.closest("button, input")) startRenaming(row.dataset.row);
});

list.addEventListener("keydown", (event) => {
  const row = rowOf(event.target);
  if (!row || event.target !== row) return;
  const nodes = visibleRows();
  const node = store.node(row.dataset.row);
  const index = nodes.indexOf(node);
  const go = (next) => {
    if (!next) return;
    store.select([next.id]);
    render();
    rows.get(next.id)?.element.focus();
  };
  if (event.key === "ArrowDown") go(nodes[index + 1]);
  else if (event.key === "ArrowUp") go(nodes[index - 1]);
  else if (event.key === "ArrowRight" && node.children.length > 0 && !open.has(node.id)) {
    open.add(node.id);
    render();
  } else if (event.key === "ArrowRight") go(inListOrder(node)[0]);
  else if (event.key === "ArrowLeft" && open.has(node.id)) {
    open.delete(node.id);
    render();
  } else if (event.key === "ArrowLeft") go(node.parent);
  else if (event.key === "F2" || event.key === "Enter") startRenaming(node.id);
  else return;
  event.preventDefault();
});

export const addAndNamePage = () => {
  actions.addPage();
  startRenaming(store.selection[0]);
};
addPage.addEventListener("click", addAndNamePage);

let frame = null;
const renderSoon = () => {
  frame ??= requestAnimationFrame(() => {
    frame = null;
    render();
  });
};
store.watch(renderSoon);
watchUi(renderSoon);
