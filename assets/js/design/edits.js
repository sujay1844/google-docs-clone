import { apply, compose } from "./change.js";
import { height, union, width } from "./geometry.js";
import { placeBetween, placesBetween } from "./order.js";
import { isFlow, layoutOf, sizing } from "./style.js";
import { ancestors, buildTree, NOT_SHARED, OPTIONAL } from "./tree.js";

// Changes to a design, made from what people do. Nothing here changes anything itself.
// `rectOf` gives the rectangle of a node on the canvas.

const OWN = ["text", "fill", "gradient", "color", "image", "alt", "link", "hidden"]; // Same as in layer.ex
const PLACE = ["x", "y", "x2", "y2", "px", "py"];
const round = Math.round;

export const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("");
};

const composeAll = (changes) => changes.reduce(compose, {});
const pick = (values, keys) => Object.fromEntries(keys.filter((key) => key in values).map((key) => [key, values[key]]));
const omit = (values, keys) => Object.fromEntries(Object.entries(values).filter(([key]) => !keys.includes(key)));

export const canHave = (node, key) => !node.instance || OWN.includes(key);

// In a copy of a part, a value that's removed would be the part's again.
const without = (node, key) => {
  if (key === "alt" && node.instance) return "";
  return OPTIONAL.includes(key) && (node.instance || node.of) ? "none" : null;
};

// Inside an instance, layers belong to the part. Values that differ are on the instance.
export const setValues = (node, values) => {
  const own = Object.entries(values).map(([key, value]) => [key, value ?? without(node, key)]);
  if (!node.instance) return { [node.id]: { set: Object.fromEntries(own) } };
  const set = own.filter(([key]) => OWN.includes(key)).map(([key, value]) => [`over:${node.path}:${key}`, value]);
  return { [node.instance]: { set: Object.fromEntries(set) } };
};
export const setAll = (nodes, valuesFor) =>
  composeAll(nodes.map((node) => setValues(node, typeof valuesFor === "function" ? valuesFor(node) : valuesFor)));

// Leaves out layers that are in others of the list.
export const highest = (nodes) => nodes.filter((node) => !ancestors(node).some((parent) => nodes.includes(parent)));
export const inTreeOrder = (tree, nodes) => [...tree.nodes.values()].filter((node) => nodes.includes(node));
export const canMove = (node) => !node.instance && !node.layer.locked;
export const canHold = (node) => node.layer.type === "frame" && !node.of && !node.instance && !node.layer.locked;

/// Places

const placeOf = (parent) => (parent ? layoutOf(parent.layer) : null);

// The `order` values for `count` new layers at `index` between the children of a frame.
const ordersAt = (siblings, index, count) =>
  placesBetween(siblings[index - 1]?.layer.order, siblings[index]?.layer.order, count);

// Values that put a layer at this rectangle in a parent without a layout, or on the canvas.
// It keeps the sides it's pinned to. With `sizes`, also its width and height.
export const valuesAt = (layer, box, parentBox, { sizes = [] } = {}) => {
  const values = {};
  for (const [axis, pin, offset, other, size, start, end] of [
    ["x", "px", "x", "x2", "w", "left", "right"],
    ["y", "py", "y", "y2", "h", "top", "bottom"],
  ]) {
    const pinned = parentBox ? (layer[pin] ?? "start") : "start";
    const outer = parentBox ?? { left: 0, top: 0 };
    if (pinned === "end") values[offset] = round(outer[end] - box[end]);
    else if (pinned === "center") values[offset] = round(box[start] + box[end] - outer[start] - outer[end]) / 2; // Can be half
    else values[offset] = round(box[start] - outer[start]);
    if (pinned === "both") values[other] = round(outer[end] - box[end]);
    if (!sizes.includes(axis)) continue;
    if (pinned !== "both") values[size] = round(box[end] - box[start]);
    values[axis === "x" ? "sw" : "sh"] = null;
  }
  return values;
};

// What a layer loses when it goes to another parent.
const unpinned = (layer) => pick({ px: null, py: null, x2: null, y2: null }, PLACE.filter((key) => key in layer));

const unplaced = (layer) => Object.fromEntries(PLACE.filter((key) => key in layer).map((key) => [key, null]));

// A layer that filled its parent, or had both sides pinned, gets the size that it had.
const fixedSize = (node, box) => ({
  ...((sizing(node.layer, "x", placeOf(node.parent)) === "fill" || node.layer.px === "both") && { sw: null, w: round(width(box)) }),
  ...((sizing(node.layer, "y", placeOf(node.parent)) === "fill" || node.layer.py === "both") && { sh: null, h: round(height(box)) }),
});

const others = (siblings, nodes) => siblings.filter(({ id }) => !nodes.some((node) => node.id === id));

// Moves layers to these rectangles in a frame without a layout, or to the canvas. They
// come in front of the others there. With `floats`, also when they were there already.
export const moveTo = (tree, nodes, boxes, parent, parentBox, { floats = false } = {}) => {
  const siblings = others(parent?.children ?? tree.roots, nodes);
  const isNew = nodes.filter((node) => floats || node.parent?.id !== parent?.id);
  const orders = ordersAt(siblings, siblings.length, isNew.length);
  return composeAll(
    nodes.map((node, i) => {
      const { layer } = node;
      if (!isNew.includes(node)) return setValues(node, valuesAt(layer, boxes[i], parentBox));
      const loose = { ...layer, px: undefined, py: undefined };
      return setValues(node, {
        ...unpinned(layer),
        ...fixedSize(node, boxes[i]),
        ...valuesAt(loose, boxes[i], parentBox),
        parent: parent?.id ?? null,
        order: orders[isNew.indexOf(node)],
      });
    }),
  );
};

// Moves layers to a place between the children of a frame with a layout.
export const moveBetween = (nodes, boxes, parent, index) => {
  const orders = ordersAt(others(parent.children, nodes), index, nodes.length);
  return composeAll(
    nodes.map((node, i) =>
      setValues(node, {
        order: orders[i],
        ...(node.parent?.id !== parent.id && {
          parent: parent.id,
          ...unplaced(node.layer),
          ...(node.layer.px === "both" && { sw: "fill" }),
          ...(node.layer.py === "both" && { h: round(height(boxes[i])) }),
        }),
      }),
    ),
  );
};

/// Making layers

// A copy of a node that can be put anywhere, also in another design: its values, with
// those in it as `children`. A copy of a part is an instance of it.
export const toCopy = (node, tree) => {
  const { layer, id } = node;
  const values = omit(layer, ["parent", "order", "part", "of", "isMissing"]);
  const copy = { ...values, children: node.children.map((child) => toCopy(child, tree)) };
  // Where the part doesn't exist, the rest of the copy is used.
  if (layer.part) return { ...copy, instance: { ...pick(values, ["name", ...PLACE]), type: "instance", of: id } };
  if (node.of && !node.instance) return { ...copy, instance: omit(tree.source[id], ["parent", "order"]) };
  return copy;
};

// New layers from copies, between the children of `parent` at `index`.
export const insert = (design, copies, parentId, orders) => {
  const change = {};
  const add = (copy, parent, order) => {
    const { children = [], instance, ...values } = copy;
    const id = newId();
    const isInstance = instance && design[instance.of]?.part;
    const layer = isInstance ? { ...instance, ...pick(values, PLACE) } : values;
    const known = Object.fromEntries(Object.entries(layer).filter(([, value]) => value !== undefined));
    change[id] = { new: { ...known, order, ...(parent && { parent }) } };
    if (isInstance) return id;
    const inner = placesBetween(null, null, children.length);
    children.forEach((child, i) => add(child, id, inner[i]));
    return id;
  };
  const ids = copies.map((copy, i) => add(copy, parentId, orders[i]));
  return { change, ids };
};

export const insertAt = (design, copies, parent, index, siblings = parent?.children ?? []) =>
  insert(design, copies, parent?.id, ordersAt(siblings, index, copies.length));

// Copies of layers right after each of them.
export const duplicate = (design, tree, nodes) => {
  const results = nodes.map((node) => {
    const siblings = node.parent?.children ?? tree.roots;
    return insertAt(design, [toCopy(node, tree)], node.parent, siblings.indexOf(node) + 1, siblings);
  });
  return { change: composeAll(results.map(({ change }) => change)), ids: results.flatMap(({ ids }) => ids) };
};

/// Parts

const allInside = (node) => [node, ...(node.of ? [] : node.children.flatMap(allInside))];

// Turns instances into plain layers that look the same.
export const detach = (design, nodes) =>
  composeAll(
    nodes.map((node) => {
      const { children, instance: _, ...values } = toCopy(node, { source: design });
      const { parent, order } = design[node.id];
      const orders = placesBetween(null, null, children.length);
      const { change } = insert(design, children, node.id, orders);
      return { ...change, [node.id]: { new: { ...values, order, ...(parent && { parent }) } } };
    }),
  );

// Removes layers with everything in them. Instances of a part that goes away become
// plain layers. Inside an instance, a layer can only be hidden.
export const remove = (design, tree, nodes) => {
  const [inInstances, own] = [nodes.filter((node) => node.instance), highest(nodes.filter((node) => !node.instance))];
  const gone = own.flatMap(allInside);
  const ids = new Set(gone.map(({ id }) => id));
  const parts = gone.filter(({ layer }) => layer.part).map(({ id }) => id);
  let detached = {};
  let current = design;
  // One instance at a time, because the plain layers can have more instances in them.
  const nextInstance = () =>
    [...buildTree(current).nodes.values()].find((node) => !node.instance && parts.includes(node.of) && !ids.has(node.id));
  for (let node = parts.length > 0 && nextInstance(); node; node = nextInstance()) {
    const change = detach(current, [node]);
    detached = compose(detached, change);
    current = apply(current, change);
  }
  return composeAll([
    detached,
    Object.fromEntries(gone.map(({ id }) => [id, { del: true }])),
    ...inInstances.map((node) => setValues(node, { hidden: true })),
  ]);
};

// What an instance has differently from its part, other than its place and size
export const differences = (layer) =>
  Object.keys(layer).filter((key) => !["type", "of", "w", "h", "sw", "sh", ...NOT_SHARED].includes(key));

// Instances of a part, and whether showing `node` in a part would have it show itself.
export const instancesOf = (tree, id) => [...tree.nodes.values()].filter((node) => node.of === id && !node.instance);
export const wouldLoop = (tree, partId, parent) => {
  const above = parent ? [parent, ...ancestors(parent)] : [];
  const uses = (id, seen = new Set()) => {
    if (seen.has(id)) return seen;
    seen.add(id);
    const part = tree.nodes.get(id);
    if (part) allInside(part).forEach((node) => node.of && uses(node.of, seen));
    return seen;
  };
  const used = uses(partId);
  return above.some(({ id }) => used.has(id));
};
export const canGoIn = (tree, nodes, parent) =>
  !nodes
    .flatMap((node) => [node, ...allInside(node)])
    .some((node) => (node.of || node.layer.part) && wouldLoop(tree, node.of ?? node.id, parent));
// The parts that copies use, see `toCopy`.
export const partsIn = (copies) =>
  copies.flatMap(({ instance, children = [] }) => [...(instance ? [instance.of] : []), ...partsIn(children)]);

/// Frames around layers

// Text in the middle, such as on a button, stays there when its words change.
const centering = (layer, inner, outer) => {
  if (layer.type !== "text" || layer.sw !== "hug") return {};
  const isCentered = (size, start, end) => size(outer) - size(inner) > 2 && Math.abs(outer[start] + outer[end] - inner[start] - inner[end]) < 2.5;
  return { ...(isCentered(width, "left", "right") && { px: "center" }), ...(isCentered(height, "top", "bottom") && { py: "center" }) };
};

export const group = (tree, nodes, rectOf, values = {}) => {
  const ordered = inTreeOrder(tree, highest(nodes));
  const last = ordered.at(-1);
  const { parent } = last;
  const siblings = parent?.children ?? tree.roots;
  const boxes = ordered.map((node) => rectOf(node.id));
  const box = union(boxes);
  const id = newId();
  const isPlaced = !isFlow(placeOf(parent));
  const layer = {
    type: "frame",
    name: "Group",
    w: round(width(box)),
    h: round(height(box)),
    ...(isPlaced && valuesAt({}, box, parent && rectOf(parent.id))),
    order: placeBetween(last.layer.order, siblings[siblings.indexOf(last) + 1]?.layer.order),
    ...(parent && { parent: parent.id }),
    ...values,
  };
  const orders = placesBetween(null, null, ordered.length);
  const moves = ordered.map((node, i) => {
    const pins = centering(node.layer, boxes[i], box);
    return setValues(node, {
      ...unpinned(node.layer),
      ...fixedSize(node, boxes[i]),
      ...valuesAt(pins, boxes[i], box),
      ...pins,
      parent: id,
      order: orders[i],
    });
  });
  return { change: composeAll([{ [id]: { new: layer } }, ...moves]), id };
};

// Takes the layers out of frames and removes those frames.
export const ungroup = (tree, frames, rectOf) => {
  const ids = [];
  const changes = frames.map((frame) => {
    const { parent, children } = frame;
    const siblings = parent?.children ?? tree.roots;
    const orders = placesBetween(frame.layer.order, siblings[siblings.indexOf(frame) + 1]?.layer.order, children.length);
    const isPlaced = !isFlow(placeOf(parent));
    const moves = children.map((node, i) => {
      ids.push(node.id);
      const box = rectOf(node.id) ?? rectOf(frame.id);
      return setValues(node, {
        ...unpinned(node.layer),
        ...(isPlaced ? { ...fixedSize(node, box), ...valuesAt({}, box, parent && rectOf(parent.id)) } : {}),
        parent: parent?.id ?? null,
        order: orders[i],
      });
    });
    return composeAll([...moves, { [frame.id]: { del: true } }]);
  });
  return { change: composeAll(changes), ids };
};

/// Layouts

const spread = (values) => (values.length === 0 ? 0 : [...values].sort((a, b) => a - b)[values.length >> 1]);
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

// Gives a frame another layout, with its layers about where they were.
export const setLayout = (node, layout, rectOf) => {
  const before = layoutOf(node.layer);
  const { children } = node;
  if (before === layout) return {};
  const box = rectOf(node.id);
  const boxes = new Map(children.map((child) => [child, rectOf(child.id) ?? box]));

  if (layout === "free") {
    const placed = children.map((child) =>
      setValues(child, { ...fixedSize(child, boxes.get(child)), ...valuesAt({}, boxes.get(child), box) }),
    );
    // Without a layout, a frame can't be as large as what's in it.
    const size = { w: round(width(box)), h: round(height(box)), ...(node.layer.sw === "hug" && { sw: null }), ...(node.layer.sh === "hug" && { sh: null }) };
    return composeAll([setValues(node, { layout: null, ...size }), ...placed]);
  }
  if (isFlow(before)) return setValues(node, { layout });

  const isColumn = layout === "column";
  const byPlace = (a, b) => {
    const [one, other] = [boxes.get(a), boxes.get(b)];
    if (isColumn) return one.top - other.top || one.left - other.left;
    if (layout === "row") return one.left - other.left || one.top - other.top;
    // In a grid, layers that are next to each other are on the same line.
    const isSameLine = one.top < other.bottom && other.top < one.bottom;
    return isSameLine ? one.left - other.left : one.top - other.top;
  };
  const ordered = [...children].sort(byPlace);
  const gaps = ordered.slice(1).map((child, i) => {
    const [previous, next] = [boxes.get(ordered[i]), boxes.get(child)];
    return isColumn ? next.top - previous.bottom : next.left - previous.right;
  });
  const inner = ordered.length > 0 ? union([...boxes.values()]) : box;
  const orders = placesBetween(null, null, ordered.length);
  const values = {
    layout,
    gap: clamp(round(spread(gaps)), 0, 200),
    padX: clamp(round(Math.min(inner.left - box.left, box.right - inner.right)), 0, 200),
    padY: clamp(round(Math.min(inner.top - box.top, box.bottom - inner.bottom)), 0, 200),
  };
  const moves = ordered.map((child, i) => {
    const isWide = child.layer.px === "both";
    return setValues(child, { order: orders[i], ...unplaced(child.layer), ...(isWide && { sw: "fill" }) });
  });
  return composeAll([setValues(node, values), ...moves]);
};

// Pins a layer to another side of its frame, without moving it.
export const pin = (node, axis, side, rectOf) => {
  const key = axis === "x" ? "px" : "py";
  const pinned = { ...node.layer, [key]: side };
  const all = valuesAt(pinned, rectOf(node.id), rectOf(node.parent.id), { sizes: node.layer.type === "text" && axis === "y" ? [] : [axis] });
  const keys = axis === "x" ? ["x", "x2", "w", "sw"] : ["y", "y2", "h", "sh"];
  const kept = pick(all, keys);
  // A text that's as wide as its words stays that way, unless both sides are pinned.
  if (node.layer.sw === "hug" && axis === "x" && side !== "both") {
    delete kept.sw;
    delete kept.w;
  }
  return setValues(node, { ...(side !== "both" && node.layer[axis + "2"] !== undefined && { [axis + "2"]: null }), ...kept, [key]: side === "start" ? null : side });
};

/// Lining up

export const align = (nodes, axis, side, rectOf) => {
  const [start, end] = axis === "x" ? ["left", "right"] : ["top", "bottom"];
  const boxes = nodes.map((node) => rectOf(node.id));
  // One layer lines up with its frame, several with each other.
  const outer = nodes.length === 1 && nodes[0].parent ? rectOf(nodes[0].parent.id) : union(boxes);
  return composeAll(
    nodes.map((node, i) => {
      const box = boxes[i];
      const offset = { start: outer[start] - box[start], end: outer[end] - box[end] }[side] ?? (outer[start] + outer[end] - box[start] - box[end]) / 2;
      const moved = { ...box, [start]: box[start] + offset, [end]: box[end] + offset };
      return setValues(node, valuesAt(node.layer, moved, node.parent && rectOf(node.parent.id)));
    }),
  );
};

// The same space between each of three or more layers.
export const distribute = (nodes, axis, rectOf) => {
  const [start, end] = axis === "x" ? ["left", "right"] : ["top", "bottom"];
  const ordered = nodes.map((node) => ({ node, box: rectOf(node.id) })).sort((a, b) => a.box[start] - b.box[start]);
  const first = ordered[0].box[start];
  const last = Math.max(...ordered.map(({ box }) => box[end]));
  const used = ordered.reduce((sum, { box }) => sum + box[end] - box[start], 0);
  const gap = (last - first - used) / (ordered.length - 1);
  let at = first;
  return composeAll(
    ordered.map(({ node, box }) => {
      const size = box[end] - box[start];
      const moved = { ...box, [start]: at, [end]: at + size };
      at += size + gap;
      return setValues(node, valuesAt(node.layer, moved, node.parent && rectOf(node.parent.id)));
    }),
  );
};

// In front of or behind the others in the same frame. In a layout, that's later or earlier.
export const restack = (tree, nodes, where) => {
  const byParent = Map.groupBy(inTreeOrder(tree, nodes), ({ parent }) => parent);
  const changes = [...byParent].map(([parent, moving]) => {
    const siblings = parent?.children ?? tree.roots;
    const others = siblings.filter((node) => !moving.includes(node));
    const [low, high] = [siblings.indexOf(moving[0]), siblings.indexOf(moving.at(-1))];
    const before = (index) => siblings.slice(0, index).filter((node) => !moving.includes(node)).length;
    const index = { front: others.length, back: 0, forward: Math.min(before(high) + 1, others.length), backward: Math.max(before(low) - 1, 0) }[where];
    const orders = ordersAt(others, index, moving.length);
    return composeAll(moving.map((node, i) => setValues(node, { order: orders[i] })));
  });
  return composeAll(changes);
};

// What to call a layer
export const nameOf = ({ layer, of }) => {
  if (layer.name) return layer.name;
  if (layer.type === "text" && layer.text?.trim()) return layer.text.trim().slice(0, 60).toWellFormed();
  if (of) return "Part";
  return { frame: "Frame", text: "Text", rect: "Rectangle", ellipse: "Ellipse", image: "Picture" }[layer.type];
};
