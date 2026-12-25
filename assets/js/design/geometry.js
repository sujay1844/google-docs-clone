// Rectangles are { left, top, right, bottom } on the canvas.
export const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
export const width = ({ left, right }) => right - left;
export const height = ({ top, bottom }) => bottom - top;
export const between = (a, b) => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  right: Math.max(a.x, b.x),
  bottom: Math.max(a.y, b.y),
});
export const move = ({ left, top, right, bottom }, x, y) => ({ left: left + x, top: top + y, right: right + x, bottom: bottom + y });
export const union = (rects) => ({
  left: Math.min(...rects.map(({ left }) => left)),
  top: Math.min(...rects.map(({ top }) => top)),
  right: Math.max(...rects.map(({ right }) => right)),
  bottom: Math.max(...rects.map(({ bottom }) => bottom)),
});
export const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
export const contains = (rect, { x, y }) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
const middle = (low, high) => (low + high) / 2;
export const center = ({ left, top, right, bottom }) => ({ x: middle(left, right), y: middle(top, bottom) });

const AXES = [
  { name: "x", start: "left", end: "right", cross: ["top", "bottom"] },
  { name: "y", start: "top", end: "bottom", cross: ["left", "right"] },
];

// How far to move `box` so that its edges or its center line up with others that are
// close, and the lines to show for that. `edges` says which of its edges can move.
export const snap = (box, others, distance, edges = { x: ["start", "middle", "end"], y: ["start", "middle", "end"] }) => {
  const result = { x: 0, y: 0, guides: [] };
  for (const { name, start, end, cross } of AXES) {
    const lines = (r) => ({ start: r[start], middle: middle(r[start], r[end]), end: r[end] });
    const own = lines(box);
    let best = null;
    for (const other of others)
      for (const at of Object.values(lines(other)))
        for (const edge of edges[name]) {
          const offset = at - own[edge];
          if (Math.abs(offset) <= distance && (!best || Math.abs(offset) < Math.abs(best))) best = offset;
        }
    if (best === null) continue;
    result[name] = best;
    // Every line that it's on now, from one end of what lines up to the other
    const places = new Map();
    for (const other of others)
      for (const at of Object.values(lines(other)))
        for (const edge of edges[name])
          if (Math.abs(at - own[edge] - best) < 0.01) places.set(at, [...(places.get(at) ?? [box]), other]);
    for (const [at, boxes] of places)
      result.guides.push({
        axis: name,
        at,
        from: Math.min(...boxes.map((r) => r[cross[0]])),
        to: Math.max(...boxes.map((r) => r[cross[1]])),
      });
  }
  return result;
};

// The rectangle after dragging `handle`, such as "e" or "nw", by x and y. Past the other
// side, it's turned over.
export const resize = (box, handle, x, y, { keepRatio = false, fromCenter = false } = {}) => {
  const [w, h] = [width(box), height(box)];
  const horizontal = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const vertical = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  const factor = fromCenter ? 2 : 1;
  const [draggedX, draggedY] = [w + horizontal * x * factor, h + vertical * y * factor];
  let newWidth = Math.max(1, Math.abs(draggedX));
  let newHeight = Math.max(1, Math.abs(draggedY));
  if (keepRatio && w > 0 && h > 0) {
    const scales = [horizontal && newWidth / w, vertical && newHeight / h].filter(Boolean);
    const scale = scales.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a));
    newWidth = Math.max(1, w * scale);
    newHeight = Math.max(1, h * scale);
  }
  // The side that isn't dragged stays where it is.
  const place = (low, high, size, direction, isTurned) => {
    if (fromCenter || direction === 0) return size === high - low ? low : middle(low, high) - size / 2;
    if (direction > 0) return isTurned ? low - size : low;
    return isTurned ? high : high - size;
  };
  return rect(
    place(box.left, box.right, newWidth, horizontal, draggedX < 0),
    place(box.top, box.bottom, newHeight, vertical, draggedY < 0),
    newWidth,
    newHeight,
  );
};

// Which place a point is at between the boxes in a row, column or grid.
export const slotAt = (point, boxes, layout, wraps = false) => {
  if (layout === "column") return boxes.filter((box) => center(box).y < point.y).length;
  if (layout === "row" && !wraps) return boxes.filter((box) => center(box).x < point.x).length;
  if (boxes.length === 0) return 0;
  const distance = (box) => {
    const outside = (low, high, at) => Math.max(low - at, 0, at - high);
    // A line that the point is on comes first.
    return outside(box.top, box.bottom, point.y) * 1000 + Math.abs(center(box).x - point.x);
  };
  const nearest = boxes.reduce((best, box, i) => (distance(box) < distance(boxes[best]) ? i : best), 0);
  return point.x > center(boxes[nearest]).x ? nearest + 1 : nearest;
};
