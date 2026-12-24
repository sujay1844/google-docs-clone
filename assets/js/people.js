import { Presence } from "phoenix";
import { channel } from "./document_socket";
import { clientId } from "./identity";
import { quill } from "./editor";
import { transformRange } from "./sync";

const FLAG_MS = 2000;
const HUES = [255, 25, 150, 310, 65, 200, 350, 110]; // Neighbors in the list look different

const cssColor = (color) => `oklch(0.55 0.17 ${HUES[color % HUES.length]})`;

const cursors = quill.getModule("cursors");
const ranges = new Map(); // Client id -> selection, in local document positions
const flagTimers = new Map();

const presence = new Presence(channel);

const initials = (name) => {
  const words = name.split(/\s+/).filter(Boolean);
  return [words[0], words.slice(1).at(-1)].map((word) => [...(word ?? "")][0]).join("").toUpperCase();
};

const renderPerson = ({ id, name, color }) => {
  const label = document.createElement("span");
  label.className = "sr-only";
  label.textContent = id === clientId ? `${name} (you)` : name;

  const item = document.createElement("li");
  item.className = "avatar";
  item.style.backgroundColor = cssColor(color);
  item.dataset.initials = initials(name);
  item.title = label.textContent;
  item.append(label);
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

export { onArrival, showCursor, transformCursors };
