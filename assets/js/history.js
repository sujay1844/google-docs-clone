import { cssColor } from "./colors";
import { FORMATS } from "./formats";
import { base, operations, startPlayer } from "./player";
import Quill from "./quill";
import { Timeline, placeOf } from "./timeline";

const { Attributor, Scope } = Quill.import("parchment");
const Author = new Attributor("author", "data-author", { scope: Scope.INLINE });
Quill.register({ "formats/author": Author });

const quill = new Quill("#editor", {
  readOnly: true,
  formats: [...FORMATS, "author"],
  modules: { table: true, cursors: { hideDelayMs: 0 } },
});
const cursors = quill.getModule("cursors");
const timeline = new Timeline(base, operations);
const showAuthors = document.getElementById("show-authors");

const showCursor = (operation) => {
  cursors.clearCursors();
  if (!operation) return;
  cursors.createCursor("author", operation.name, operation.color);
  cursors.moveCursor("author", { index: placeOf(operation.delta), length: 0 });
  cursors.toggleFlag("author", true);
};

const scrollTo = (index) => {
  const bounds = quill.getBounds(index);
  if (!bounds) return;
  const top = bounds.top + quill.container.getBoundingClientRect().top;
  if (top < 120 || top > innerHeight - 160) scrollBy({ top: top - innerHeight / 2 });
};

showAuthors.addEventListener("change", () =>
  quill.container.classList.toggle("show-authors", showAuthors.checked),
);

const sheet = new CSSStyleSheet();
timeline.authors.forEach((_, number) =>
  sheet.insertRule(`.show-authors [data-author="${number}"] {
    background-color: color-mix(in oklch, ${cssColor(number)} 22%, transparent);
  }`),
);
document.adoptedStyleSheets = [sheet];

startPlayer(timeline, (position, { before, operation, follow }) => {
  // Playing goes one step at a time, which is quicker than starting over.
  if (before !== null && position > before && position - before < 20)
    timeline.operations.slice(before, position).forEach(({ delta }) => quill.updateContents(delta, "api"));
  else quill.setContents(timeline.at(position), "api");
  showCursor(operation);
  if (follow && operation) scrollTo(placeOf(operation.delta));
});
