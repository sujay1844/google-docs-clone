import { cssColor } from "./colors";
import { name } from "./identity";

// What the version history of documents and designs have in common: the list of versions,
// the bar to go to any point in time, and the button that plays all of it.

const FILM_MS = 20_000; // How long the whole history takes
const FRAME_MS = 40;
const LONGEST_STEP_MS = 150;

export const { base, operations } = JSON.parse(document.getElementById("history").textContent);

const slider = document.getElementById("position");
const play = document.getElementById("play");
const moment = document.getElementById("moment");
const sessionList = document.getElementById("sessions");
const restore = document.getElementById("restore");
const latest = document.getElementById("latest");
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

// `render` shows a position. It gets the one from before, or null at first, and the
// operation that led to it. With `follow`, that has to be visible.
export const startPlayer = (timeline, render) => {
  const authorName = (number) => timeline.authors[number] ?? "Someone";
  let position = null;
  let timer = null;

  const show = (next, { follow = false } = {}) => {
    const operation = timeline.operations[next - 1];
    const by = operation && { ...operation, name: authorName(operation.author), color: cssColor(operation.author) };
    render(next, { before: position, operation: by, follow });
    position = next;

    slider.value = position;
    moment.textContent = by ? `${time.format(by.at)}, ${by.name}` : "The beginning";
    slider.setAttribute("aria-valuetext", moment.textContent);
    restore.elements.revision.value = operation?.revision ?? timeline.operations[0]?.revision - 1;
    restore.hidden = position === timeline.length;
    if (latest) latest.hidden = !restore.hidden;
    [...sessionList.querySelectorAll("button")].forEach((button) => {
      const { start, end } = button.session;
      button.setAttribute("aria-current", position > start && position <= end);
    });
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
    const stepMs = Math.min(FILM_MS / timeline.length, LONGEST_STEP_MS);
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
  slider.addEventListener("input", () => jump(Number(slider.value)));

  /// The list of sessions

  const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

  const renderSession = (session) => {
    const item = document.getElementById("session").content.firstElementChild.cloneNode(true);
    const button = item.querySelector("button");
    button.session = session;
    item.querySelector("[data-when]").textContent = `${day.format(session.from)}, ${clock.formatRange(session.from, session.to)}`;
    item.querySelector("[data-loss]").hidden = !session.isLoss;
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

  restore.elements.name.value = name;
  sessionList.append(...timeline.sessions().reverse().map(renderSession));
  slider.max = timeline.length;
  [slider, play].forEach((control) => (control.disabled = timeline.length === 0));
  if (timeline.length > 0) paintSlider();
  show(timeline.length);
};
