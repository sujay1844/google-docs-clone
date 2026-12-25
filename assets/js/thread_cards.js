import { channel } from "./document_socket";

export const DRAFT = "draft"; // The id of a thread that wasn't sent yet

const template = document.getElementById("thread");
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

// The cards that show comments, with everything people can do there. Where they are on
// the page is up to `comments.js`, and to `design/comments.js` for designs.
//   threads  id -> thread
//   startOf  gives `payload`, which says what a new thread is about, or an `error`
//   isGone   whether what a thread is about was deleted
export const createCards = ({ threads, startOf, isGone, onActivate, onRemove, onResize }) => {
  const cards = new Map(); // Id -> element
  const rendered = new WeakMap(); // Element -> what it shows
  let role = window.props.role;

  const canEdit = () => ["owner", "editor"].includes(role);
  const canComment = () => canEdit() || role === "commenter";
  const isMine = (comment) => comment.user_id && comment.user_id === window.props.user_id;
  const canDelete = (comment) =>
    role === "owner" || isMine(comment) || (!comment.user_id && canEdit());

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
        onResize();
      });
      return;
    }
    const { error, payload } = startOf(thread);
    if (error) return showError(DRAFT, error);
    push(thread, "comment:start", { ...payload, body }).receive("ok", ({ id }) => {
      onRemove(DRAFT);
      onActivate(id);
    });
  };

  const createCard = (thread) => {
    const card = template.content.firstElementChild.cloneNode(true);
    const form = card.querySelector("form");
    const input = form.querySelector("textarea");
    input.placeholder = thread.id === DRAFT ? "Write a comment" : "Reply";
    input.setAttribute("aria-label", input.placeholder);
    form.querySelector("button").textContent = thread.id === DRAFT ? "Comment" : "Reply";

    card.addEventListener("click", () => onActivate(thread.id, true));
    card.addEventListener("focusin", () => onActivate(thread.id));
    input.addEventListener("input", onResize);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(threads.get(thread.id), input);
      if (event.key === "Escape") onActivate(null);
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit(threads.get(thread.id), input);
    });
    return card;
  };

  const render = (thread) => {
    if (!cards.has(thread.id)) cards.set(thread.id, createCard(thread));
    const card = cards.get(thread.id);
    const orphaned = isGone(thread);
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
    if (thread.id === DRAFT) actions.append(button("Cancel", () => onRemove(DRAFT)));
    if (thread.id !== DRAFT && (canEdit() || isMine(thread.comments[0]))) {
      const resolve = () => {
        if (!thread.resolved) onActivate(null);
        push(thread, "comment:resolve", { thread: thread.id, resolved: !thread.resolved });
      };
      actions.append(button(thread.resolved ? "Reopen" : "Resolve", resolve));
    }
  };

  const setRole = (newRole) => (role = newRole);
  return { cards, render, setRole, canComment };
};
