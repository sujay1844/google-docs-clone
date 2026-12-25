import { drawExtra, rectOf, redraw, setUi, stage, store, view } from "./canvas.js";
import { height, width } from "./geometry.js";
import { handleTool, hitAt } from "./pointer.js";
import { channel } from "../document_socket.js";
import { createCards, DRAFT } from "../thread_cards.js";

// Comments are pins on the canvas. They stay in their place in a layer, also when it's
// moved or gets another size.

const popover = document.getElementById("comment-popover");
const showResolved = document.getElementById("show-resolved");
const threads = new Map();
let activeId = null;

const { cards, render: renderThread, setRole, canComment } = createCards({
  threads,
  startOf: ({ layer, x, y }) => ({ payload: { layer, x, y } }),
  isGone: ({ layer }) => Boolean(layer) && !store.design[layer],
  onActivate: (id, isClick) => !isClick && activate(id),
  onRemove: (id) => remove(id),
  onResize: () => redraw(),
});

const placeOf = ({ layer, x, y }) => {
  if (!layer) return { x, y };
  const box = view.elementOf(layer) && rectOf(layer);
  return box && { x: box.left + x * width(box), y: box.top + y * height(box) };
};

const isShown = (thread) => !thread.resolved || thread.id === activeId || showResolved.getAttribute("aria-pressed") === "true";
showResolved.addEventListener("click", () => {
  const isOn = showResolved.getAttribute("aria-pressed") === "true";
  showResolved.setAttribute("aria-pressed", String(!isOn));
  showResolved.textContent = isOn ? "Show resolved comments" : "Hide resolved comments";
  redraw();
});

drawExtra(() => {
  const pins = [...threads.values()]
    .filter(isShown)
    .map((thread) => [thread, placeOf(thread)])
    .filter(([, place]) => place)
    .map(([thread, place]) => {
      const { x, y } = stage.toStage(place);
      const [first] = thread.comments;
      return {
        key: `pin-${thread.id}`,
        className: `pin ${thread.id === activeId ? "active" : ""} ${thread.resolved ? "resolved" : ""}`,
        left: x,
        top: y,
        text: first ? ([...first.author][0] ?? "?").toUpperCase() : "+",
        data: { pin: thread.id },
      };
    });
  placePopover();
  return pins;
});

const placePopover = () => {
  const thread = threads.get(activeId);
  popover.hidden = !thread;
  if (!thread) return;
  const place = placeOf(thread);
  const { x, y } = place ? stage.toStage(place) : { x: 24, y: 24 };
  const { width, height } = stage.box;
  const { offsetWidth, offsetHeight } = popover;
  const left = x + offsetWidth + 24 > width ? x - offsetWidth - 16 : x + 24;
  popover.style.left = `${Math.max(8, Math.min(left, width - offsetWidth - 8))}px`;
  popover.style.top = `${Math.max(8, Math.min(y - 28, height - offsetHeight - 8))}px`;
};

const render = () => {
  const thread = threads.get(activeId);
  threads.forEach(renderThread);
  showResolved.hidden = ![...threads.values()].some(({ resolved }) => resolved);
  const card = thread && cards.get(activeId);
  if (card) {
    card.classList.add("active");
    card.classList.toggle("draft", activeId === DRAFT);
    if (popover.firstElementChild !== card) popover.replaceChildren(card);
  } else popover.replaceChildren();
  redraw();
};

const remove = (id) => {
  threads.delete(id);
  cards.delete(id);
  if (activeId === id) activeId = null;
  render();
};

const activate = (id) => {
  if (id === activeId) return;
  if (activeId === DRAFT && id !== DRAFT) {
    threads.delete(DRAFT);
    cards.delete(DRAFT);
  }
  activeId = threads.has(id) ? id : null;
  render();
};

handleTool("comment", (event, at) => {
  setUi({ tool: "select" });
  if (!canComment()) return;
  const hit = hitAt(event);
  // In a copy of a part, layers can go away with the part. The copy itself stays.
  const layer = hit && (hit.instance ?? hit.id);
  const box = layer && rectOf(layer);
  const place = box ? { layer, x: (at.x - box.left) / width(box), y: (at.y - box.top) / height(box) } : { layer: null, ...at };
  cards.delete(DRAFT);
  threads.set(DRAFT, { id: DRAFT, ...place, comments: [] });
  activeId = null;
  activate(DRAFT);
  placePopover(); // Only what's visible can get the keyboard
  cards.get(DRAFT).querySelector("textarea").focus({ preventScroll: true });
});

stage.element.addEventListener("click", ({ target }) => {
  const pin = target.dataset.pin;
  if (pin) activate(pin === DRAFT ? DRAFT : Number(pin));
});
// A click elsewhere closes it, unless that would lose what someone wrote.
stage.element.addEventListener("pointerdown", ({ target }) => {
  if (target.dataset.pin || popover.contains(target)) return;
  const isWriting = activeId === DRAFT && cards.get(DRAFT)?.querySelector("textarea").value.trim();
  if (!isWriting) activate(null);
}, true);
["pointerdown", "wheel", "contextmenu", "keydown"].forEach((type) => popover.addEventListener(type, (event) => event.stopPropagation()));

export const receiveThreads = (received) => {
  [...threads.keys()]
    .filter((id) => id !== DRAFT && !received.some((thread) => thread.id === id))
    .forEach((id) => {
      threads.delete(id);
      cards.delete(id);
      if (activeId === id) activeId = null;
    });
  received.forEach((thread) => threads.set(thread.id, thread));
  render();
};

export const setCommentRole = (role) => {
  setRole(role);
  popover.classList.toggle("read-only", !canComment());
  document.querySelector("[data-tool=comment]").hidden = !canComment();
  if (!role) threads.clear();
  render();
};

export const startComments = () => {
  channel.on("thread", (thread) => {
    const wasResolved = threads.get(thread.id)?.resolved;
    threads.set(thread.id, thread);
    if (thread.resolved && !wasResolved && thread.id === activeId) activeId = null;
    render();
  });
  channel.on("thread_deleted", ({ id }) => remove(id));
};
