import { canResize, rectOf, rectOfAll, setUi, stage, store, ui, view } from "./canvas.js";
import { compose } from "./change.js";
import {
  canGoIn, canHold, canMove, duplicate, highest, inTreeOrder, insertAt, moveBetween, moveTo, newId, setAll, setValues, valuesAt,
} from "./edits.js";
import { between, contains, height, move, overlaps, rect, resize, slotAt, snap, union, width } from "./geometry.js";
import { newLayer } from "./new_layers.js";
import { isFlow, layoutOf, sizing } from "./style.js";
import { startTyping, stopTyping } from "./text_editing.js";
import { ancestors, isInside } from "./tree.js";

const DRAG_PX = 3;
const TOUCH_DRAG_PX = 8;
const SNAP_PX = 6;
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_PX = 8;
const EDGE_PX = 28;
const EDGE_SPEED = 12;
const LONG_PRESS_MS = 500;
const HALF_LINE = 11;

/// What's under the pointer

const nodesAt = ({ clientX, clientY }) =>
  document.elementsFromPoint(clientX, clientY).map((element) => view.nodeAt(element)).filter(Boolean);

// Locked layers let everything through to what's behind them.
const isLocked = (node) => [node, ...ancestors(node)].some(({ layer }) => layer.locked);
export const hitAt = (event) => nodesAt(event).find((node) => !isLocked(node)) ?? null;

const chainOf = (node) => [...ancestors(node).reverse(), node];

// Clicking selects a layer on a page, or one next to what's selected already. Going deeper
// takes a double click, or the Ctrl/Cmd key.
const pickFrom = (node, isDeep) => {
  if (!node || isDeep) return node;
  const chain = chainOf(node);
  const open = new Set(store.selected.flatMap(ancestors));
  return chain.findLast(({ parent }) => parent && open.has(parent)) ?? chain[1] ?? chain[0];
};

const isPageFrame = (node) => !node.parent && node.layer.type === "frame";

// A page being selected doesn't mean that what's in it is.
const isInSelection = (picked) =>
  picked && store.selected.some((node) => node === picked || (isInside(picked, node) && !isPageFrame(node)));

const isPartOf = (node, ids) => [node, ...ancestors(node)].some(({ id }) => ids.includes(id));

// The frame that something would go in at this place. `moving` has the ids of layers that
// can't go in themselves. A frame that's too small for `box` only counts when it's `home`.
const frameAt = (event, { moving = [], box = null, home = null } = {}) => {
  const movingNodes = moving.map((id) => store.node(id)).filter(Boolean);
  const isPossible = (node) => canHold(node) && !isLocked(node) && canGoIn(store.tree, movingNodes, node);
  const isLargeEnough = (node) => {
    const own = rectOf(node.id);
    return !box || !node.parent || node.id === home || (width(own) >= width(box) && height(own) >= height(box));
  };
  const at = nodesAt(event).find((node) => !isPartOf(node, moving));
  return (at && [at, ...ancestors(at)].find((node) => isPossible(node) && isLargeEnough(node))) ?? null;
};

/// Gestures: from pressing the button until letting go. Each can have `move`, `end`
/// and `cancel`. All get the event and the place on the canvas.

let gesture = null;
let last = null; // The latest pointer event of the gesture
let scrolling = null;

const pan = (event) => {
  let { clientX, clientY } = event;
  stage.element.classList.add("panning");
  const stop = () => stage.element.classList.remove("panning");
  return {
    move: (event) => {
      stage.pan(event.clientX - clientX, event.clientY - clientY);
      ({ clientX, clientY } = event);
    },
    end: stop,
    cancel: stop,
  };
};

const select = (start, { page, keep }) => {
  const before = keep ? store.selection : [];
  return {
    scrolls: true,
    move: (_event, at) => {
      const marquee = between(start, at);
      setUi({ marquee });
      const inside = (root) =>
        root.children.filter((node) => !node.layer.hidden && !node.layer.locked && rectOf(node.id) && overlaps(rectOf(node.id), marquee));
      const isWhole = (root) => {
        const box = rectOf(root.id);
        return [{ x: box.left, y: box.top }, { x: box.right, y: box.bottom }].every((corner) => contains(marquee, corner));
      };
      const found = page
        ? store.tree.roots.filter(({ id }) => id === page).flatMap(inside) // Unless someone just deleted it
        : store.tree.roots
            .filter(({ layer }) => !layer.hidden && !layer.locked)
            .flatMap((root) => {
              if (!isPageFrame(root) || isWhole(root)) return overlaps(rectOf(root.id), marquee) ? [root] : [];
              return inside(root);
            });
      store.select([...before, ...found.map(({ id }) => id)]);
    },
    end: () => setUi({ marquee: null }),
    cancel: () => {
      setUi({ marquee: null });
      store.select(before);
    },
  };
};

const snapTargets = (parent, moving) => {
  const siblings = parent?.children ?? store.tree.roots;
  const boxes = siblings.filter(({ id, layer }) => !moving.includes(id) && !layer.hidden).map(({ id }) => rectOf(id));
  return [...boxes, parent && rectOf(parent.id)].filter(Boolean);
};

const round = (box) => move(box, Math.round(box.left) - box.left, Math.round(box.top) - box.top);

// Where the line goes that shows which place a layer gets in a layout.
const slotLine = (parent, siblings, index) => {
  const box = rectOf(parent.id);
  const { padX = 0, padY = 0, wrap } = parent.layer;
  const layout = layoutOf(parent.layer);
  const [before, after] = [siblings[index - 1], siblings[index]].map((node) => node && rectOf(node.id));
  if (layout === "column") {
    const y = before && after ? (before.bottom + after.top) / 2 : before ? before.bottom + 2 : after ? after.top - 2 : box.top + padY;
    return { left: box.left + padX, right: box.right - padX, top: y, bottom: y };
  }
  const isSameLine = before && after && before.top < after.bottom && after.top < before.bottom;
  const x = isSameLine ? (before.right + after.left) / 2 : before && (layout === "grid" || wrap || !after) ? before.right + 2 : after ? after.left - 2 : box.left + padX;
  const reference = before ?? after ?? { top: box.top + padY, bottom: box.bottom - padY };
  return { left: x, right: x, top: reference.top, bottom: reference.bottom };
};

// While a layer is dragged out of a layout, something that can't be seen keeps its place
// there, so that the others don't move until it's dropped.
const placeholders = (nodes, boxes) =>
  Object.fromEntries(
    nodes.flatMap(({ parent, layer: { order } }, i) => {
      if (!parent || !isFlow(layoutOf(parent.layer))) return [];
      const layer = { type: "rect", parent: parent.id, order, w: Math.round(width(boxes[i])), h: Math.round(height(boxes[i])) };
      return [[newId(), { new: layer }]];
    }),
  );

// Dragging layers. They follow the pointer into other frames. In a frame with a layout, a
// line shows where they'll go.
const drag = (start, nodes) => {
  const originals = inTreeOrder(store.tree, highest(nodes)).filter(({ id }) => rectOf(id));
  const originalIds = originals.map(({ id }) => id);
  const boxes = originals.map(({ id }) => rectOf(id));
  const outer = union(boxes);
  const home = originals[0].parent?.id;
  const isPageDrag = originals.every(isPageFrame);
  // What fills its place in a layout, such as a section of a page, changes places with what's
  // next to it. It only goes somewhere else with the Ctrl/Cmd key.
  const staysHome = originals.every(({ layer, parent }) => {
    const place = parent && layoutOf(parent.layer);
    return isFlow(place) && parent.id === home && sizing(layer, "x", place) === "fill";
  });
  const parentAt = (event, at, ids) => {
    const own = staysHome && !event.metaKey && !event.ctrlKey && store.node(home);
    const frame = own && contains(rectOf(home), at) ? own : frameAt(event, { moving: ids, box: outer, home });
    if (!isPageDrag) return frame ?? (own || null);
    // Pages are next to each other. Only a frame that's smaller than a page goes in it.
    const box = frame && rectOf(frame.id);
    return box && width(box) > width(outer) + 1 && height(box) > height(outer) + 1 ? frame : null;
  };
  const kept = placeholders(originals, boxes);
  let copies = null;
  let drop = null; // The change to make in the end
  let into = null; // The frame that it's in then

  const dragging = {
    scrolls: true,
    move: (event, at) => {
      stage.element.classList.add("dragging");
      // With Alt, copies are dragged and the originals stay.
      if (event.altKey) copies ??= duplicate(store.design, store.tree, originals);
      const moving = event.altKey ? originals.map((node, i) => ({ ...node, id: copies.ids[i] })) : originals;
      const base = event.altKey ? copies.change : {};
      const extra = event.altKey ? {} : kept; // Only while dragging
      const ids = moving.map(({ id }) => id);
      const others = (node) => !ids.includes(node.id) && !kept[node.id];
      const parent = parentAt(event, at, ids);
      into = parent?.id;

      const offset = { x: at.x - start.x, y: at.y - start.y };
      const fixed = event.shiftKey ? (Math.abs(offset.x) > Math.abs(offset.y) ? "y" : "x") : null;
      if (fixed) offset[fixed] = 0;
      const isFree = !parent || !isFlow(layoutOf(parent.layer));
      let guides = [];
      if (isFree) {
        const box = round(move(outer, offset.x, offset.y));
        const isSnapping = !event.metaKey && !event.ctrlKey;
        const snapped = isSnapping ? snap(box, snapTargets(parent, [...ids, ...Object.keys(kept)]), SNAP_PX / stage.zoom) : { x: 0, y: 0, guides };
        if (fixed !== "x") offset.x = box.left + snapped.x - outer.left;
        if (fixed !== "y") offset.y = box.top + snapped.y - outer.top;
        guides = snapped.guides.filter(({ axis }) => axis !== fixed);
      }
      const places = boxes.map((box) => move(box, offset.x, offset.y));

      if (isFree) {
        drop = compose(base, moveTo(store.tree, moving, places, parent, parent && rectOf(parent.id)));
        setUi({ isDragging: true, guides, slot: null });
        store.setDraft(compose(extra, drop));
      } else {
        store.setDraft(compose(compose(base, extra), moveTo(store.tree, moving, places, null, null, { floats: true })));
        const siblings = parent.children.filter(others);
        const visible = siblings.filter(({ layer }) => !layer.hidden);
        const slot = slotAt(at, visible.map(({ id }) => rectOf(id)), layoutOf(parent.layer), parent.layer.wrap);
        const index = slot < visible.length ? siblings.indexOf(visible[slot]) : siblings.length;
        drop = compose(base, moveBetween(moving, boxes, { ...parent, children: siblings }, index));
        setUi({ isDragging: true, guides: [], slot: slotLine(parent, visible, slot) });
      }
      store.selection = ids;
    },
    end: (event, at) => {
      if (into && !store.node(into)) dragging.move(event, at); // Someone just deleted it
      finish();
      if (drop) store.commit(drop);
    },
    cancel: () => {
      finish();
      store.selection = originalIds;
      store.setDraft(null);
    },
  };
  return dragging;
};

const finish = () => {
  stage.element.classList.remove("dragging");
  setUi({ isDragging: false, guides: [], slot: null, marquee: null });
};

const resizeBy = (start, handle) => {
  const nodes = highest(store.selected).filter(({ id }) => rectOf(id));
  const boxes = nodes.map(({ id }) => rectOf(id));
  const outer = union(boxes);
  const { parent } = nodes[0];
  const isPlaced = !parent || !isFlow(layoutOf(parent.layer));
  const targets = isPlaced ? snapTargets(parent, nodes.map(({ id }) => id)) : [];
  const parentBoxes = nodes.map((node) => node.parent && rectOf(node.parent.id));
  const axes = [/[ew]/.test(handle) && "x", /[ns]/.test(handle) && "y"].filter(Boolean);
  let change = null; // Not only in the draft, which ends when an upload adds a picture meanwhile

  const valuesFor = (node, box, parentBox) => {
    const isText = node.layer.type === "text";
    const sizes = isText ? axes.filter((axis) => axis === "x") : axes;
    if (node.parent && isFlow(layoutOf(node.parent.layer)))
      return Object.assign({}, ...sizes.map((axis) => (axis === "x" ? { w: Math.round(width(box)), sw: null } : { h: Math.round(height(box)), sh: null })));
    return valuesAt(node.layer, box, parentBox, { sizes });
  };

  return {
    scrolls: true,
    move: (event, at) => {
      const isPicture = nodes.length === 1 && nodes[0].layer.type === "image" && handle.length === 2;
      const options = { keepRatio: event.shiftKey !== isPicture, fromCenter: event.altKey };
      let [x, y] = [at.x - start.x, at.y - start.y];
      let next = resize(outer, handle, x, y, options);
      let guides = [];
      if (isPlaced && !options.keepRatio && !event.metaKey && !event.ctrlKey) {
        // The side that moves, which is the other one after dragging it past the opposite side
        const side = (isEnd, isStart, isPast) => (isEnd || isStart ? [isEnd !== isPast ? "end" : "start"] : []);
        const edges = {
          x: side(handle.includes("e"), handle.includes("w"), Math.abs(x) > width(outer) && !options.fromCenter && x > 0 === handle.includes("w")),
          y: side(handle.includes("s"), handle.includes("n"), Math.abs(y) > height(outer) && !options.fromCenter && y > 0 === handle.includes("n")),
        };
        const snapped = snap(next, targets, SNAP_PX / stage.zoom, edges);
        ({ guides } = snapped);
        next = resize(outer, handle, x + snapped.x, y + snapped.y, options);
      }
      const scale = { x: width(next) / Math.max(width(outer), 1), y: height(next) / Math.max(height(outer), 1) };
      const place = (box) =>
        nodes.length === 1
          ? next
          : rect(next.left + (box.left - outer.left) * scale.x, next.top + (box.top - outer.top) * scale.y, width(box) * scale.x, height(box) * scale.y);
      setUi({ guides });
      change = setAll(nodes, (node) => valuesFor(node, place(boxes[nodes.indexOf(node)]), parentBoxes[nodes.indexOf(node)]));
      store.setDraft(change);
    },
    end: () => {
      finish();
      if (change) store.commit(change);
    },
    cancel: () => {
      finish();
      store.setDraft(null);
    },
  };
};

// Drawing a new layer. Without dragging, it gets a size that's likely to be right.
const drawLayer = (event, start, type) => {
  const parent = frameAt(event);
  const parentBox = parent && rectOf(parent.id);
  const isPlaced = !parent || !isFlow(layoutOf(parent.layer));
  const siblings = parent?.children ?? store.tree.roots;
  const index = isPlaced ? siblings.length : slotAt(start, siblings.map(({ id }) => rectOf(id) ?? parentBox), layoutOf(parent.layer), parent.layer.wrap);
  const targets = snapTargets(parent, []);
  let made = null;
  let drawn = null;

  const make = (box, isSized) => {
    const layer = newLayer(type, { isSized, onCanvas: !parent });
    const size = isSized ? { w: Math.round(width(box)), ...(type !== "text" && { h: Math.round(height(box)) }) } : {};
    const place = isPlaced ? valuesAt({}, box, parentBox) : {};
    const { change, ids } = insertAt(store.design, [{ ...layer, ...size, ...place }], parent, index, siblings);
    // The id stays the same while drawing.
    const [id] = ids;
    made ??= id;
    return { [made]: change[id] };
  };

  return {
    scrolls: true,
    move: (event, at) => {
      let to = at;
      let guides = [];
      if (isPlaced && !event.metaKey && !event.ctrlKey) {
        const pointer = snap(rect(at.x, at.y, 0, 0), targets, SNAP_PX / stage.zoom, { x: ["start"], y: ["start"] });
        ({ guides } = pointer);
        to = { x: at.x + pointer.x, y: at.y + pointer.y };
      }
      if (event.shiftKey) {
        const side = Math.max(Math.abs(to.x - start.x), Math.abs(to.y - start.y));
        to = { x: start.x + Math.sign(to.x - start.x || 1) * side, y: start.y + Math.sign(to.y - start.y || 1) * side };
      }
      setUi({ guides });
      const box = between(start, to);
      drawn = make({ ...box, right: Math.max(box.right, box.left + 1), bottom: Math.max(box.bottom, box.top + 1) }, true);
      store.setDraft(drawn);
      store.selection = [made];
    },
    end: (_event, _at, wasDragged) => {
      finish();
      const change = wasDragged ? drawn : make(rect(start.x, start.y - (type === "text" ? HALF_LINE : 0), 0, 0), false);
      setUi({ tool: "select" });
      const group = `text-${made}`;
      store.commit(change, { select: [made], group: type === "text" ? group : null });
      if (type === "text") startTyping(made, { group, wraps: !wasDragged });
    },
    cancel: () => {
      finish();
      store.setDraft(null);
    },
  };
};

/// Starting them

let lastClick = null;
let onClickWith = null; // Another tool, such as for comments
export const handleTool = (tool, onClick) => (onClickWith = { ...onClickWith, [tool]: onClick });

const isDouble = (event) =>
  lastClick &&
  event.timeStamp - lastClick.timeStamp < DOUBLE_CLICK_MS &&
  Math.hypot(event.clientX - lastClick.clientX, event.clientY - lastClick.clientY) < DOUBLE_CLICK_PX;

const openDeeper = (event) => {
  const hit = hitAt(event);
  const [current] = store.selected;
  if (!hit) return;
  if (hit.layer.type === "text") {
    store.select([hit.id]);
    return ui.canEdit && startTyping(hit.id, { at: event });
  }
  const chain = chainOf(hit);
  const next = chain[chain.indexOf(current) + 1];
  store.select([(chain.includes(current) && next ? next : hit).id]);
};

const press = (event, at) => {
  const { handle, label } = event.target.dataset;
  const isTouch = event.pointerType === "touch";
  const keep = event.shiftKey;
  if (onClickWith?.[ui.tool]) return { end: (event, at, wasDragged) => !wasDragged && onClickWith[ui.tool](event, at) };
  if (!ui.canEdit || ui.tool === "hand") return { ...pan(event), isPan: true };
  if (ui.tool !== "select") return drawLayer(event, at, ui.tool);
  if (handle) return resizeBy(at, handle);

  if (label) {
    const isSelected = store.selection.includes(label);
    if (keep) store.select(isSelected ? store.selection.filter((id) => id !== label) : [...store.selection, label]);
    else if (!isSelected) store.select([label]);
    const nodes = store.selected.filter((node) => canMove(node) && !node.parent);
    const dragging = nodes.length > 0 ? drag(at, nodes) : {};
    return isDouble(event) ? { ...dragging, end: endOr(dragging, () => renameListener(label)) } : dragging;
  }

  const started = pressOn(event, at, { isTouch, keep });
  return isDouble(event) && !keep ? { ...started, end: endOr(started, () => openDeeper(event)) } : started;
};

// Ends a drag as usual, but without one it does something else.
const endOr = ({ end }, action) => (event, at, wasDragged) => (wasDragged ? end?.(event, at, true) : action());

const pressOn = (event, at, { isTouch, keep }) => {
  const hit = hitAt(event);
  const isDeep = event.metaKey || event.ctrlKey;
  const picked = pickFrom(hit, isDeep);
  if (!picked || (isPageFrame(picked) && !isDeep)) {
    // One finger on a phone scrolls, like everywhere else.
    if (isTouch) return { ...pan(event), end: (_event, _at, wasDragged) => !wasDragged && store.select(picked ? [picked.id] : []) };
    const marquee = select(at, { page: picked?.id, keep });
    return { ...marquee, end: (_event, _at, wasDragged) => (wasDragged ? marquee.end() : !keep && store.select(picked ? [picked.id] : [])) };
  }

  const isSelected = isInSelection(picked) || isInSelection(hit);
  if (isTouch && !isSelected) return { ...pan(event), end: (_event, _at, wasDragged) => !wasDragged && store.select([picked.id]) };
  // What was selected already can still be dragged as a whole. Only a click changes it.
  const click = () => {
    if (!keep) return store.select([picked.id]);
    const { selection } = store;
    store.select(selection.includes(picked.id) ? selection.filter((id) => id !== picked.id) : [...selection, picked.id]);
  };
  if (!isSelected) click();
  const outsideInstance = store.selected.map((node) => (node.instance ? store.node(node.instance) : node));
  const nodes = highest([...new Set(outsideInstance)]).filter((node) => canMove(node) && !isPageFrame(node));
  const dragging = nodes.length > 0 ? drag(at, nodes) : {};
  return { ...dragging, end: (event, at, wasDragged) => (wasDragged ? dragging.end?.(event, at) : isSelected && click()) };
};

let renameListener = () => {};
export const onRename = (listener) => (renameListener = listener);

/// Pointers, of which a touch screen has several

const touches = new Map();
const fingers = () => [...touches.values()];
const pinch = () => {
  const measure = () => {
    const [a, b] = fingers();
    return {
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      clientX: (a.clientX + b.clientX) / 2,
      clientY: (a.clientY + b.clientY) / 2,
    };
  };
  let before = measure();
  return {
    move: () => {
      if (touches.size < 2) return;
      const now = measure();
      stage.pan(now.clientX - before.clientX, now.clientY - before.clientY);
      stage.zoomTo((stage.zoom * now.distance) / Math.max(before.distance, 1), now);
      before = now;
    },
  };
};

const begin = (event, started, { isDragged = false } = {}) => {
  gesture = { ...started, from: event, isDragged };
  last = event;
  if (started.scrolls) scrolling = requestAnimationFrame(scrollAtEdge);
};

const stop = () => {
  cancelAnimationFrame(scrolling);
  gesture = null;
};

export const cancelGesture = () => {
  if (!gesture) return false;
  const { cancel, isDragged } = gesture;
  stop();
  if (isDragged) cancel?.();
  return isDragged;
};
export const isBusy = () => Boolean(gesture?.isDragged);

// Dragging to the edge shows what's past it.
const scrollAtEdge = () => {
  scrolling = requestAnimationFrame(scrollAtEdge);
  if (!gesture?.isDragged) return;
  const { left, top, right, bottom } = stage.box;
  const push = (low, high, at) => (at < low + EDGE_PX ? 1 : at > high - EDGE_PX ? -1 : 0) * EDGE_SPEED;
  const [x, y] = [push(left, right, last.clientX), push(top, bottom, last.clientY)];
  if (x === 0 && y === 0) return;
  stage.pan(x, y);
  gesture.move?.(last, stage.toCanvas(last));
};

let longPress = null;
let menuListener = () => {};
export const onMenu = (listener) => (menuListener = listener);

stage.element.addEventListener("pointerdown", (event) => {
  if (event.target.closest("[data-typing], [data-pin]")) return; // Those have their own clicks
  // Ends typing in the panels first, for what was selected until now.
  document.activeElement?.blur?.();
  stopTyping();
  clearTimeout(longPress);
  if (event.pointerType === "touch") {
    touches.set(event.pointerId, event);
    if (touches.size === 2) {
      cancelGesture();
      begin(event, pinch(), { isDragged: true });
      return;
    }
    longPress = setTimeout(() => {
      if (!gesture || gesture.isDragged || !ui.canEdit) return;
      stop();
      openMenu(event);
    }, LONG_PRESS_MS);
  }
  if (gesture || event.button === 2) return;
  stage.element.setPointerCapture(event.pointerId);
  const started = event.button === 1 || spaceIsDown ? pan(event) : event.button === 0 && press(event, stage.toCanvas(event));
  if (started) begin(event, started);
});

// After a tap, the browser would take the keyboard away from what the tap opened.
stage.element.addEventListener("mousedown", (event) => {
  if (!event.target.closest("[data-typing], #comment-popover")) event.preventDefault();
});

const follow = (event) => {
  if (!gesture) return;
  last = event;
  const { from } = gesture;
  const distance = Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY);
  if (!gesture.isDragged && distance < (event.pointerType === "touch" ? TOUCH_DRAG_PX : DRAG_PX)) return;
  clearTimeout(longPress);
  gesture.isDragged = true;
  gesture.move?.(event, stage.toCanvas(event));
};

stage.element.addEventListener("pointermove", (event) => {
  if (touches.has(event.pointerId)) touches.set(event.pointerId, event);
  if (gesture) return follow(event);
  if (event.pointerType === "touch") return;
  const { handle, label } = event.target.dataset;
  const isFree = !handle && ui.tool === "select" && ui.canEdit && !event.target.closest("[data-typing]");
  const picked = isFree ? (label ?? pickFrom(hitAt(event), event.metaKey || event.ctrlKey)?.id) : null;
  setUi({ hovered: picked && store.node(picked) && !(isPageFrame(store.node(picked)) && !label) ? picked : null });
});

const release = (event) => {
  touches.delete(event.pointerId);
  clearTimeout(longPress);
  if (!gesture || (event.pointerType === "touch" && touches.size > 0)) return;
  const { end, isDragged } = gesture;
  stop();
  end?.(event, stage.toCanvas(event), isDragged);
  lastClick = isDragged || isDouble(event) ? null : event;
};
stage.element.addEventListener("pointerup", release);
stage.element.addEventListener("pointercancel", (event) => {
  touches.delete(event.pointerId);
  clearTimeout(longPress);
  cancelGesture();
});
stage.element.addEventListener("pointerleave", () => setUi({ hovered: null }));

const openMenu = (event) => {
  const picked = pickFrom(hitAt(event), event.metaKey || event.ctrlKey) ?? store.node(event.target.dataset.label);
  if (!isInSelection(picked)) store.select(picked ? [picked.id] : []);
  menuListener(event);
};
stage.element.addEventListener("contextmenu", (event) => {
  if (event.target.closest("[data-typing]")) return;
  event.preventDefault();
  if (ui.canEdit && !gesture) openMenu(event);
});

/// Keys that change a gesture

let spaceIsDown = false;
const setSpace = (isDown) => {
  spaceIsDown = isDown;
  stage.element.classList.toggle("can-pan", isDown);
};
export const isTypingIn = (target) =>
  Boolean(target?.closest?.("input:not([type=range], [type=checkbox], [type=color]), textarea, [contenteditable]"));
// Buttons, sliders and such have their own use for keys like the space bar and the arrows.
export const isControl = (target) => Boolean(target?.closest?.("input, textarea, select, button, a, summary, [contenteditable]"));

addEventListener("keydown", (event) => {
  if (event.code === "Space" && !isControl(event.target)) {
    event.preventDefault();
    setSpace(true);
  }
});
addEventListener("keyup", (event) => event.code === "Space" && setSpace(false));
addEventListener("blur", () => setSpace(false));

// Shift, Alt and Ctrl/Cmd do something in the middle of a drag too.
const refresh = (event) => {
  if (!gesture?.isDragged || !["Shift", "Alt", "Control", "Meta"].includes(event.key)) return;
  event.preventDefault();
  const { clientX, clientY, pointerType, target } = last;
  const { shiftKey, altKey, ctrlKey, metaKey } = event;
  follow({ clientX, clientY, pointerType, target, shiftKey, altKey, ctrlKey, metaKey });
};
addEventListener("keydown", refresh);
addEventListener("keyup", refresh);
