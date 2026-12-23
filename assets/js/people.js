import { Presence } from "phoenix";
import { channel } from "./document_socket";
import { clientId } from "./identity";
import { quill } from "./quill";

const FLAG_MS = 2000;
const HUES = [255, 25, 150, 310, 65, 200, 350, 110]; // Neighbors in the list look different

const cssColor = (color) => `oklch(0.55 0.17 ${HUES[color % HUES.length]})`;

const cursors = quill.getModule("cursors");
const ranges = new Map(); // Client id -> selection, in local document positions
const flagTimers = new Map();

const presence = new Presence(channel);

const renderPerson = ({ id, name, color }) => {
  const dot = document.createElement("span");
  dot.className = "size-2.5 rounded-full";
  dot.style.backgroundColor = cssColor(color);

  const item = document.createElement("li");
  item.className = "flex items-center gap-1.5";
  item.append(dot, id === clientId ? `${name} (you)` : name);
  return item;
};

presence.onSync(() => {
  const people = presence.list((id, { metas: [{ name, color }] }) => ({ id, name, color }));
  document.getElementById("people").replaceChildren(...people.map(renderPerson));

  people
    .filter(({ id }) => id !== clientId)
    .forEach(({ id, name, color }) => {
      cursors.createCursor(id, name, cssColor(color));
      cursors.moveCursor(id, ranges.get(id));
    });
});

presence.onLeave((id, { metas }) => {
  if (metas.length > 0) return;
  ranges.delete(id);
  cursors.removeCursor(id);
});

const onArrival = (callback) =>
  presence.onJoin((id, current) => {
    if (!current && id !== clientId) callback();
  });

const transformRange = (range, delta, movesWithInsert = false) => {
  const start = delta.transformPosition(range.index, !movesWithInsert);
  const end = delta.transformPosition(range.index + range.length, !movesWithInsert);
  return { index: start, length: end - start };
};

// Shift cursors for an edit to the local document. Only its author's cursor moves
// along with text inserted exactly where the cursor is.
const transformCursors = (delta, author) =>
  ranges.forEach((range, id) => {
    const moved = transformRange(range, delta, id === author);
    ranges.set(id, moved);
    cursors.moveCursor(id, moved);
  });

const showCursor = (id, range) => {
  if (range) ranges.set(id, range);
  else ranges.delete(id);
  cursors.moveCursor(id, range);

  // Show the name briefly whenever someone moves.
  cursors.toggleFlag(id, true);
  clearTimeout(flagTimers.get(id));
  flagTimers.set(id, setTimeout(() => cursors.toggleFlag(id, false), FLAG_MS));
};

export { onArrival, showCursor, transformCursors, transformRange };
