import { quill } from "./editor";
import { startPeople } from "./people";
import { transformRange } from "./sync";

const FLAG_MS = 2000;

const cursors = quill.getModule("cursors");
const ranges = new Map(); // Client id -> selection, in local document positions
const flagTimers = new Map();

startPeople({
  onPeople: (people) =>
    people.forEach(({ id, name, color }) => {
      cursors.createCursor(id, name, color);
      cursors.moveCursor(id, ranges.get(id));
    }),
  onLeave: (id) => {
    ranges.delete(id);
    cursors.removeCursor(id);
  },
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

export { showCursor, transformCursors };
