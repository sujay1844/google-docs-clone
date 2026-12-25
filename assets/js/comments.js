import { channel } from "./document_socket";
import { quill } from "./editor";
import { transformAnchor } from "./sync";

const GAP = 8;
const DRAFT = "draft";

const panel = document.getElementById("comments");
const list = document.getElementById("comment-list");
const page = document.getElementById("page");
const addButton = document.getElementById("add-comment");
const openButton = document.getElementById("open-comments");
const showResolved = document.getElementById("show-resolved");
const template = document.getElementById("thread");
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const threads = new Map(); // Id -> thread, with `range` in local document positions
const cards = new Map(); // Id -> element
const rendered = new WeakMap(); // Element -> what it shows
let early = []; // Threads about a version of the document that we don't have yet
let activeId = null;
let role = window.props.role;
let sync = null;
let frame = null;

const canEdit = () => ["owner", "editor"].includes(role);
const canComment = () => canEdit() || role === "commenter";
const isMine = (comment) => comment.user_id && comment.user_id === window.props.user_id;
const canDelete = (comment) =>
  role === "owner" || isMine(comment) || (!comment.user_id && canEdit());

const isVisible = (thread) => !thread.resolved || showResolved.checked;

/// Highlights in the text

const toDomRange = ({ index, length }) => {
  const [start, startOffset, end, endOffset] = quill.selection.rangeToNative({ index, length });
  if (!start || !end) return null;
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  return range;
};

const highlight = () => {
  if (!globalThis.CSS?.highlights) return;
  const ranges = { comment: [], "active-comment": [] };
  for (const thread of threads.values()) {
    if (thread.range.length === 0 || !isVisible(thread)) continue;
    const range = toDomRange(thread.range);
    if (range) ranges[thread.id === activeId ? "active-comment" : "comment"].push(range);
  }
  Object.entries(ranges).forEach(([name, list]) => CSS.highlights.set(name, new Highlight(...list)));
};

/// Cards next to the text

const button = (label, onClick) => {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "cursor-pointer rounded px-1.5 py-0.5 font-medium text-blue-700 hover:bg-slate-100";
  element.textContent = label;
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return element;
};

const renderComment = (thread, comment) => {
  const element = document.getElementById("comment").content.firstElementChild.cloneNode(true);
  element.querySelector("[data-author]").textContent = comment.author;
  const time = element.querySelector("time");
  time.dateTime = comment.at;
  time.textContent = dateFormat.format(new Date(comment.at));
  element.querySelector("[data-body]").textContent = comment.body;
  if (canDelete(comment)) {
    const deletesReplies = comment === thread.comments[0] && thread.comments.length > 1;
    element.querySelector("header").append(
      button("Delete", () => {
        if (deletesReplies && !confirm("Delete this comment and all replies to it?")) return;
        push(thread, "comment:delete", { thread: thread.id, comment: comment.id });
      }),
    );
  }
  return element;
};

const showError = (id, message = "") => {
  const error = cards.get(id)?.querySelector("[role=alert]");
  if (error) error.textContent = message;
};

const push = (thread, event, payload) => {
  showError(thread.id);
  return channel
    .push(event, payload)
    .receive("error", ({ reason }) => showError(thread.id, reason))
    .receive("timeout", () => showError(thread.id, "That wasn't sent. Check your connection."));
};

const submit = (thread, input) => {
  const body = input.value.trim();
  if (!body) return;
  if (thread.id !== DRAFT) {
    push(thread, "comment:reply", { thread: thread.id, body }).receive("ok", () => {
      input.value = "";
      layOut();
    });
    return;
  }
  // The server has to know the text before we can say where it is.
  if (!sync.saved) {
    showError(DRAFT, "Your last edits aren't saved yet. Try again in a moment.");
    return;
  }
  push(thread, "comment:start", { ...thread.range, revision: sync.revision, body }).receive("ok", ({ id }) => {
    remove(DRAFT);
    activate(id);
  });
};

const createCard = (thread) => {
  const card = template.content.firstElementChild.cloneNode(true);
  const form = card.querySelector("form");
  const input = form.querySelector("textarea");
  input.placeholder = thread.id === DRAFT ? "Write a comment" : "Reply";
  input.setAttribute("aria-label", input.placeholder);
  form.querySelector("button").textContent = thread.id === DRAFT ? "Comment" : "Reply";

  card.addEventListener("click", () => activate(thread.id, true));
  card.addEventListener("focusin", () => activate(thread.id));
  input.addEventListener("input", layOut);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(threads.get(thread.id), input);
    if (event.key === "Escape") activate(null);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(threads.get(thread.id), input);
  });
  return card;
};

const renderThread = (thread) => {
  if (!cards.has(thread.id)) cards.set(thread.id, createCard(thread));
  const card = cards.get(thread.id);
  const orphaned = thread.range.length === 0;
  card.querySelector("[data-quote]").textContent = thread.quote ?? "";
  card.querySelector("[data-quote]").hidden = !thread.quote || !(orphaned || thread.resolved);
  card.querySelector("[data-orphaned]").hidden = !orphaned;
  // Leave the rest alone while someone types, so that text in it can be selected.
  const state = [thread.comments, thread.resolved, role];
  if (rendered.get(card)?.every((value, i) => value === state[i])) return;
  rendered.set(card, state);
  card.querySelector("[data-comments]").replaceChildren(
    ...thread.comments.map((comment) => renderComment(thread, comment)),
  );
  const actions = card.querySelector("[data-actions]");
  actions.replaceChildren();
  if (thread.id === DRAFT) actions.append(button("Cancel", () => remove(DRAFT)));
  if (thread.id !== DRAFT && (canEdit() || isMine(thread.comments[0]))) {
    const resolve = () => {
      if (!thread.resolved) activate(null);
      push(thread, "comment:resolve", { thread: thread.id, resolved: !thread.resolved });
    };
    actions.append(button(thread.resolved ? "Reopen" : "Resolve", resolve));
  }
};

const inOrder = () =>
  [...threads.values()].filter(isVisible).sort((a, b) => a.range.index - b.range.index);

// Puts every card next to its text. The active one goes exactly there, and the
// others make room.
const layOut = () => {
  const ordered = inOrder();
  const elements = ordered.map(({ id }) => cards.get(id));
  if (elements.some((element, i) => list.children[i] !== element) || list.children.length !== elements.length)
    list.replaceChildren(...elements);

  const origin = list.getBoundingClientRect().top - quill.container.getBoundingClientRect().top;
  const wanted = ordered.map(({ range }) => (quill.getBounds(range.index)?.top ?? 0) - origin);
  const heights = elements.map((element) => element.offsetHeight + GAP);
  const tops = [];
  const active = Math.max(ordered.findIndex(({ id }) => id === activeId), 0);
  wanted.forEach((top, i) => {
    if (i < active) return;
    tops[i] = i === active ? Math.max(top, 0) : Math.max(top, tops[i - 1] + heights[i - 1]);
  });
  for (let i = active - 1; i >= 0; i--) tops[i] = Math.min(wanted[i], tops[i + 1] - heights[i]);
  // Cards that got pushed above the page push everything down again.
  if (tops[0] < 0) {
    tops[0] = 0;
    for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i], tops[i - 1] + heights[i - 1]);
  }
  elements.forEach((element, i) => element.style.setProperty("--top", `${tops[i]}px`));
};

const render = () => {
  const open = [...threads.values()].filter(({ id, resolved }) => id !== DRAFT && !resolved).length;
  const resolved = [...threads.values()].filter(({ resolved }) => resolved).length;
  openButton.querySelector("[data-label]").textContent = open ? `Comments (${open})` : "Comments";
  openButton.hidden = threads.size === 0;
  showResolved.parentElement.hidden = resolved === 0;
  document.getElementById("resolved-count").textContent = resolved;
  threads.forEach(renderThread);
  cards.forEach((card, id) => {
    card.classList.toggle("active", id === activeId);
    card.classList.toggle("draft", id === DRAFT);
  });
  layOut();
  highlight();
};

const remove = (id) => {
  threads.delete(id);
  cards.get(id)?.remove();
  cards.delete(id);
  if (activeId === id) activeId = null;
  render();
};

const activate = (id, scroll = false) => {
  if (id === activeId) return;
  if (activeId === DRAFT && !cards.get(DRAFT)?.querySelector("textarea").value.trim()) {
    threads.delete(DRAFT);
    cards.delete(DRAFT);
  }
  activeId = id;
  if (id) panel.classList.add("open");
  render();
  const thread = threads.get(id);
  if (!scroll || !thread) return;
  const bounds = quill.getBounds(thread.range.index);
  const top = bounds.top + quill.container.getBoundingClientRect().top;
  if (top < 150 || top > innerHeight - 100) scrollBy({ top: top - innerHeight / 3, behavior: "smooth" });
};

/// Starting a comment

const startDraft = () => {
  const range = quill.getSelection() ?? lastSelection;
  if (!range?.length || !canComment()) return;
  addButton.hidden = true;
  cards.delete(DRAFT);
  threads.set(DRAFT, { id: DRAFT, range, comments: [] });
  activate(DRAFT);
  render();
  cards.get(DRAFT).querySelector("textarea").focus({ preventScroll: true });
};

let lastSelection = null;
quill.on("selection-change", (range, _old, source) => {
  if (range) lastSelection = range;
  addButton.hidden = !range?.length || !canComment();
  if (!range) return;
  if (range.length > 0) {
    const { top } = quill.getBounds(range.index, range.length);
    addButton.style.top = `${top + quill.container.offsetTop}px`;
    return;
  }
  if (source !== "user") return;
  const hit = inOrder().find((thread) => {
    const { index, length } = thread.range;
    return !thread.resolved && range.index > index && range.index < index + length;
  });
  activate(hit?.id ?? null);
});

quill.on("text-change", () => (addButton.hidden ||= !quill.getSelection()?.length));

addButton.addEventListener("mousedown", (event) => event.preventDefault()); // Keep the selection
addButton.addEventListener("click", startDraft);
document.addEventListener("keydown", (event) => {
  const pressed = (event.metaKey || event.ctrlKey) && event.altKey && event.code === "KeyM";
  if (!pressed) return;
  event.preventDefault();
  startDraft();
});
openButton.addEventListener("click", () => panel.classList.toggle("open"));
document.getElementById("close-comments").addEventListener("click", () => {
  panel.classList.remove("open");
  activate(null);
});
showResolved.addEventListener("change", render);
new ResizeObserver(layOut).observe(page);

/// Keeping up with the server and with edits

// Without `received`, tries the threads that were too early before.
export const receiveThreads = (received) => {
  if (received) {
    early = [];
    [...threads.keys()]
      .filter((id) => id !== DRAFT && !received.some((thread) => thread.id === id))
      .forEach(remove);
  } else if (early.length === 0) return;

  const waiting = received ?? early;
  early = waiting.filter((thread) => thread.revision > sync.revision);
  for (const { index, length, ...thread } of waiting) {
    const range = sync.locate({ index, length }, thread.revision, transformAnchor);
    if (!range) continue;
    const wasResolved = threads.get(thread.id)?.resolved;
    if (thread.resolved && !wasResolved && thread.id === activeId) activeId = null;
    threads.set(thread.id, { ...thread, range });
  }
  render();
};

const receiveThread = (thread) => {
  early = [...early.filter(({ id }) => id !== thread.id), thread];
  receiveThreads();
};

export const followEdit = (delta) => {
  if (threads.size === 0) return;
  threads.forEach((thread) => (thread.range = transformAnchor(thread.range, delta)));
  // Wait until the editor shows the edit, and combine edits that arrive together.
  frame ??= requestAnimationFrame(() => {
    frame = null;
    render();
  });
};

export const setCommentRole = (newRole) => {
  role = newRole;
  panel.classList.toggle("read-only", !canComment());
  if (!role) threads.clear();
  render();
};

export const startComments = (documentSync) => {
  sync = documentSync;
  channel.on("thread", receiveThread);
  channel.on("thread_deleted", ({ id }) => {
    early = early.filter((thread) => thread.id !== id);
    remove(id);
  });
};
