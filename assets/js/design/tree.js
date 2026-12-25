// How the layers of a design are inside each other, with instances filled in from their
// parts. The server does the same in tree.ex.
const MAX_DEPTH = 60;
// Parts with copies of other parts in them multiply. This is what all copies together can
// have. A layer counts as one, and more when it has a long text.
const MAX_COPIED = 10_000;
// What an instance doesn't get from its part
export const NOT_SHARED = ["parent", "order", "name", "x", "y", "x2", "y2", "px", "py", "hidden", "locked", "part", "phone", "link"];
// What a copy of a part can go without when the part has it, with "none" as value
export const OPTIONAL = ["sw", "sh", "fill", "gradient", "angle", "border", "borderWidth", "radius", "shadow", "opacity", "color", "link"];

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isFrame = (layer) => layer?.type === "frame";
const isNone = (layer) => (key) => layer[key] === "none";
const withoutNone = (layer) =>
  OPTIONAL.some(isNone(layer)) ? Object.fromEntries(Object.entries(layer).filter(([key]) => !(OPTIONAL.includes(key) && layer[key] === "none"))) : layer;

// The ids of the layers in each frame, in order. Those on the canvas itself have "" as key.
// Someone can put a layer in a frame while someone else deletes that. Then it's on the
// canvas, or it would be gone.
export const childIds = (design) => {
  const children = new Map();
  Object.entries(design)
    .sort(([a, one], [b, other]) => compare(one.order, other.order) || compare(a, b))
    .forEach(([id, { parent }]) => {
      const key = parent && isFrame(design[parent]) ? parent : "";
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(id);
    });
  return children;
};

// The layers that are in each other above this one. It has some, or it would be on the canvas
// or in something that is.
const loopAbove = (design, id) => {
  const passed = new Set();
  while (!passed.has(id)) {
    passed.add(id);
    id = design[id].parent;
  }
  const all = [...passed];
  return all.slice(all.indexOf(id));
};

// Two people can put two frames in each other at the same time. One of them then goes
// to the canvas, or both would be gone.
const rootIds = (design, children) => {
  const roots = [...(children.get("") ?? [])];
  const reached = new Set();
  const reach = (id) => {
    const next = [id];
    while (next.length > 0) {
      const id = next.pop();
      if (reached.has(id)) continue;
      reached.add(id);
      next.push(...(children.get(id) ?? []));
    }
  };
  roots.forEach(reach);
  for (const id of Object.keys(design).sort(compare)) {
    if (reached.has(id)) continue;
    const root = loopAbove(design, id).sort(compare)[0];
    roots.push(root);
    reach(root);
  }
  return roots;
};

const joinPath = (path, id) => (path ? `${path}/${id}` : id);

export const buildTree = (design) => {
  const children = childIds(design);
  const nodes = new Map(); // By id
  let copied = 0;

  const fillIn = (layer, nodeId, path, inside) => {
    const part = design[layer.of];
    const own = Object.fromEntries(Object.entries(layer).filter(([key]) => !key.startsWith("over:")));
    if (!isFrame(part) || part.part !== true || inside?.parts.includes(layer.of))
      return { layer: { ...own, type: "frame", layout: "free", isMissing: true }, ids: [], inside };

    const over = {};
    for (const [key, value] of Object.entries(layer)) {
      if (!key.startsWith("over:")) continue;
      const [, target, name] = key.split(":");
      (over[inside ? joinPath(path, target) : target] ??= {})[name] = value;
    }
    for (const [target, values] of Object.entries(inside?.over ?? {})) over[target] = { ...over[target], ...values };
    const shared = Object.fromEntries(Object.entries(part).filter(([key]) => !NOT_SHARED.includes(key)));
    return {
      layer: { ...shared, ...own, type: "frame" },
      ids: children.get(layer.of) ?? [],
      inside: { root: inside?.root ?? nodeId, path: inside ? path : "", over, parts: [layer.of, ...(inside?.parts ?? [])] },
    };
  };

  // `inside` is about the instance that this layer is shown in.
  const build = (id, parent, inside, depth, root) => {
    const path = joinPath(inside?.path, id);
    const nodeId = inside ? `${inside.root}/${path}` : id;
    const source = inside ? { ...design[id], ...inside.over[path] } : design[id];
    if (inside) copied += 1 + Math.floor((source.type === "text" ? (source.text ?? "").length : 0) / 1000);
    const filled =
      source.type === "instance" ? fillIn(source, nodeId, path, inside) : { layer: source, ids: children.get(id) ?? [], inside };
    const node = {
      id: nodeId,
      layer: withoutNone(filled.layer),
      parent,
      depth,
      instance: inside?.root ?? null, // The outermost one that this layer is shown in
      path: inside ? path : null, // Where this layer is in there
      of: source.type === "instance" ? source.of : null,
    };
    nodes.set(nodeId, node);
    node.children =
      depth < MAX_DEPTH
        ? filled.ids
            .filter((child) => child !== root)
            .flatMap((child) => (filled.inside && copied >= MAX_COPIED ? [] : [build(child, node, filled.inside, depth + 1, root)]))
        : [];
    return node;
  };

  const roots = rootIds(design, children).map((id) => build(id, null, null, 0, id));
  return { roots, nodes, source: design };
};

// The frames on the canvas are the pages of a website, except for the parts.
export const isPage = (node) => !node.parent && node.layer.type === "frame" && !node.of && !node.layer.part;
// The pages of the website
export const pagesOf = (tree) => tree.roots.filter((node) => isPage(node) && !node.layer.hidden);

export const ancestors = (node) => {
  const result = [];
  for (let parent = node?.parent; parent; parent = parent.parent) result.push(parent);
  return result;
};

export const isInside = (node, other) => ancestors(node).includes(other);

export const eachNode = (nodes, visit) =>
  nodes.forEach((node) => {
    visit(node);
    eachNode(node.children, visit);
  });
