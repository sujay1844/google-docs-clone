import "phoenix_html";
import "./menus";
import "./offline";
import { unsentDocuments } from "./storage";

const SEARCH_DELAY_MS = 200;
const SENDING_MS = 1000; // Another tab can be about to finish
const UNITS = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const exact = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const describe = (date) => {
  const seconds = (Date.now() - date) / 1000;
  const [unit, length] = UNITS.find(([, length]) => seconds >= length) ?? [];
  return unit ? relative.format(-Math.floor(seconds / length), unit) : "just now";
};
const showTimes = () =>
  document.querySelectorAll("#documents time").forEach((time) => {
    const date = new Date(time.dateTime);
    time.textContent = `Edited ${describe(date)}`;
    time.title = exact.format(date);
  });

const form = document.getElementById("search");
let searches = 0;
let timer = null;

const search = async () => {
  const id = ++searches;
  const query = [...new FormData(form)].filter(([, value]) => value.trim());
  const url = `/${query.length ? `?${new URLSearchParams(query)}` : ""}`;
  const response = await fetch(url).catch(() => null);
  if (id !== searches || !response?.ok) return; // There's still the Enter key
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  if (id !== searches) return;
  document.getElementById("results").replaceWith(page.getElementById("results"));
  document.getElementById("start").hidden = page.getElementById("start").hidden;
  history.replaceState(null, "", url);
  showTimes();
};

form.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(search, SEARCH_DELAY_MS);
});
const unsent = () => unsentDocuments().catch(() => new Set());
// Logging out removes everything from this browser.
document.getElementById("log-out")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  let { size } = await unsent();
  if (size > 0) {
    await new Promise((resolve) => setTimeout(resolve, SENDING_MS));
    ({ size } = await unsent());
  }
  const what = size === 1 ? "A document has" : `${size} documents have`;
  const warning = `${what} edits that weren't sent yet, and logging out deletes them. Opening a document sends its edits. Log out anyway?`;
  if (size === 0 || confirm(warning)) event.target.submit();
});
document.querySelector("[data-submit]").addEventListener("change", ({ target }) => target.form.submit());
showTimes();
