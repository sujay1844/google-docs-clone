import { cssColor } from "./colors";
import { FORMATS } from "./formats";
import { name } from "./identity";
import Quill from "./quill";
import { Timeline, placeOf } from "./timeline";

const FILM_MS = 20_000; // How long the whole history takes at normal speed
const FRAME_MS = 40;
const LONGEST_STEP_MS = 150;

const { Attributor, Scope } = Quill.import("parchment");
const Author = new Attributor("author", "data-author", { scope: Scope.INLINE });
Quill.register({ "formats/author": Author });

const quill = new Quill("#editor", {
  readOnly: true,
  formats: [...FORMATS, "author"],
  modules: { table: true, cursors: { hideDelayMs: 0 } },
});
const cursors = quill.getModule("cursors");

const { base, operations } = JSON.parse(document.getElementById("history").textContent);
const timeline = new Timeline(base, operations);

const slider = document.getElementById("position");
const play = document.getElementById("play");
const speed = document.getElementById("speed");
const moment = document.getElementById("moment");
const showAuthors = document.getElementById("show-authors");
const sessionList = document.getElementById("sessions");
const restore = document.getElementById("restore");

const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const authorName = (number) => timeline.authors[number] ?? "Someone";

let position = null;
let timer = null;

/// The document at a point in time

const show = (next, { follow = false } = {}) => {
  // Playing goes one step at a time, which is quicker than starting over.
  if (position !== null && next > position && next - position < 20)
    timeline.operations.slice(position, next).forEach(({ delta }) => quill.updateContents(delta, "api"));
  else quill.setContents(timeline.at(next), "api");
  position = next;

  const operation = timeline.operations[position - 1];
  slider.value = position;
  moment.textContent = operation ? `${time.format(operation.at)}, ${authorName(operation.author)}` : "The beginning";
  slider.setAttribute("aria-valuetext", moment.textContent);
  restore.elements.revision.value = operation?.revision ?? timeline.operations[0]?.revision - 1;
  restore.querySelector("button").disabled = position === timeline.length;
  [...sessionList.querySelectorAll("button")].forEach((button) => {
    const { start, end } = button.session;
    button.setAttribute("aria-current", position > start && position <= end);
  });

  showCursor(operation);
  if (follow && operation) scrollTo(placeOf(operation.delta));
};

const showCursor = (operation) => {
  cursors.clearCursors();
  if (!operation) return;
  cursors.createCursor("author", authorName(operation.author), cssColor(operation.author));
  cursors.moveCursor("author", { index: placeOf(operation.delta), length: 0 });
  cursors.toggleFlag("author", true);
};

const scrollTo = (index) => {
  const bounds = quill.getBounds(index);
  if (!bounds) return;
  const top = bounds.top + quill.container.getBoundingClientRect().top;
  if (top < 120 || top > innerHeight - 160) scrollBy({ top: top - innerHeight / 2 });
};

/// Playing it like a film

const stop = () => {
  clearInterval(timer);
  timer = null;
  play.textContent = "Play";
};

const start = () => {
  if (position === timeline.length) show(0);
  play.textContent = "Pause";
  const stepMs = Math.min(FILM_MS / timeline.length, LONGEST_STEP_MS) / Number(speed.value);
  let due = position;
  timer = setInterval(() => {
    due += FRAME_MS / stepMs;
    const next = Math.min(Math.floor(due), timeline.length);
    if (next > position) show(next, { follow: true });
    if (position === timeline.length) stop();
  }, FRAME_MS);
};

const jump = (to) => {
  stop();
  show(to, { follow: true });
};

play.addEventListener("click", () => (timer ? stop() : start()));
speed.addEventListener("change", () => {
  if (!timer) return;
  stop();
  start();
});
slider.addEventListener("input", () => jump(Number(slider.value)));
showAuthors.addEventListener("change", () =>
  quill.container.classList.toggle("show-authors", showAuthors.checked),
);

/// The list of sessions

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

const renderSession = (session) => {
  const item = document.getElementById("session").content.firstElementChild.cloneNode(true);
  const button = item.querySelector("button");
  button.session = session;
  item.querySelector("[data-when]").textContent = `${day.format(session.from)}, ${clock.formatRange(session.from, session.to)}`;
  const people = [...session.authors].map((author) => {
    const person = document.createElement("span");
    person.className = "author-name";
    person.style.setProperty("--color", cssColor(author));
    person.textContent = authorName(author);
    return person;
  });
  item.querySelector("[data-who]").append(...people);
  button.addEventListener("click", () => jump(session.end));
  return item;
};

// Colors the slider by who was editing.
const paintSlider = () => {
  const stops = timeline.operations
    .map(({ author }, i) => ({ author, start: i, end: i + 1 }))
    .filter(({ author }, i, all) => all[i - 1]?.author !== author || all[i + 1]?.author !== author)
    .flatMap(({ author, start, end }) =>
      [start, end].map((at) => `${cssColor(author)} ${(at / timeline.length) * 100}%`),
    );
  slider.style.setProperty("--track", `linear-gradient(to right, ${stops.join(", ")})`);
};

const sheet = new CSSStyleSheet();
timeline.authors.forEach((_, number) =>
  sheet.insertRule(`.show-authors [data-author="${number}"] {
    background-color: color-mix(in oklch, ${cssColor(number)} 22%, transparent);
  }`),
);
document.adoptedStyleSheets = [sheet];

restore.elements.name.value = name;
sessionList.append(...timeline.sessions().reverse().map(renderSession));
slider.max = timeline.length;
[slider, play].forEach((control) => (control.disabled = timeline.length === 0));
if (timeline.length > 0) paintSlider();
show(timeline.length);
