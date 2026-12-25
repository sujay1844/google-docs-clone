import { rectOf, setUi, store, view } from "./canvas.js";
import { textChange } from "./change.js";
import { remove, setValues } from "./edits.js";
import { width } from "./geometry.js";
import { layoutOf } from "./style.js";
import { transformRange } from "../sync.js";
import Delta from "quill-delta";

const EDGE = 24;
const MIN_ROOM = 100;

// Typing in a text where it is on the canvas. The browser does the typing, and this makes
// changes of it. The other way around, it shows what others type without losing the caret.
let current = null; // { id, element, group, isComposing }

const textOf = (id) => store.node(id)?.layer.text ?? "";

// Without a line break at the end, a browser doesn't show an empty last line.
const show = (text, range) => {
  const { element } = current;
  const node = document.createTextNode(text);
  element.replaceChildren(node, document.createElement("br"));
  if (range) getSelection().setBaseAndExtent(node, range.index, node, range.index + range.length);
};

// The selected part, as positions in the text
const selectedRange = () => {
  const { element } = current;
  const selection = getSelection();
  if (!selection.rangeCount || !element.contains(selection.anchorNode)) return null;
  const range = selection.getRangeAt(0);
  const before = document.createRange();
  before.selectNodeContents(element);
  before.setEnd(range.startContainer, range.startOffset);
  return { index: before.toString().length, length: range.toString().length };
};

const save = (text) => {
  const node = store.node(current.id);
  const before = node.layer.text ?? "";
  if (text === before) return;
  // In an instance, the whole text is one value.
  const change = node.instance ? setValues(node, { text }) : { [node.id]: { text: textChange(before, text) } };
  store.commit(change, { group: current.group, joins: !current.hasTyped });
  current.hasTyped = true;
  if (current.wraps) wrapAtEdge();
};

// A new text is as wide as its words, until it gets to the edge of its frame.
const wrapAtEdge = () => {
  const { id, group } = current;
  const { layer, parent } = store.node(id);
  if (layer.sw !== "hug" || !parent || layoutOf(parent.layer) !== "free") return;
  const box = rectOf(id);
  const room = Math.round(rectOf(parent.id).right - EDGE - box.left);
  if (room >= MIN_ROOM && width(box) > room) store.commit({ [id]: { set: { sw: null, w: room } } }, { group, joins: true });
};

const replaceSelection = (inserted) => {
  const range = selectedRange();
  if (!range) return;
  const text = textOf(current.id);
  const next = text.slice(0, range.index) + inserted + text.slice(range.index + range.length);
  save(next);
  show(next, { index: range.index + inserted.length, length: 0 });
};

const onBeforeInput = (event) => {
  if (event.inputType === "historyUndo" || event.inputType === "historyRedo") return event.preventDefault();
  if (!["insertParagraph", "insertLineBreak"].includes(event.inputType)) return;
  event.preventDefault();
  replaceSelection("\n");
};
const onInput = () => {
  if (!current.isComposing) save(current.element.textContent);
};
const onPaste = (event) => {
  event.preventDefault();
  event.stopPropagation();
  replaceSelection(event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replaceAll("\0", ""));
};
const onKeyDown = (event) => {
  if (event.isComposing) return;
  event.stopPropagation(); // Letters aren't shortcuts here
  const isCommand = event.metaKey || event.ctrlKey;
  if (event.key === "Escape" || (event.key === "Enter" && isCommand)) {
    event.preventDefault();
    stopTyping();
  } else if (isCommand && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) store.redo();
    else store.undo();
  }
};
const onCompositionStart = () => (current.isComposing = true);
const onCompositionEnd = () => {
  current.isComposing = false;
  save(current.element.textContent);
  refresh();
};
const onBlur = () => stopTyping();
const LISTENERS = {
  beforeinput: onBeforeInput,
  input: onInput,
  paste: onPaste,
  keydown: onKeyDown,
  compositionstart: onCompositionStart,
  compositionend: onCompositionEnd,
  blur: onBlur,
};

export const startTyping = (id, { group = `text-${id}-${Date.now()}`, at = null, wraps = false } = {}) => {
  stopTyping();
  const element = view.elementOf(id);
  if (!element || !store.node(id)) return;
  current = { id, element, group, isComposing: false, hasTyped: false, wraps };
  view.editing = element;
  element.contentEditable = "plaintext-only";
  element.dataset.typing = "true";
  element.spellcheck = true;
  element.setAttribute("role", "textbox");
  element.setAttribute("aria-label", "Text");
  Object.entries(LISTENERS).forEach(([type, listener]) => element.addEventListener(type, listener));
  const text = textOf(id);
  show(text);
  element.focus({ preventScroll: true });
  const clicked = at && document.caretRangeFromPoint?.(at.clientX, at.clientY);
  if (clicked && element.contains(clicked.startContainer)) {
    getSelection().removeAllRanges();
    getSelection().addRange(clicked);
    // Like in other editors, a double click selects a word.
    getSelection().modify("move", "backward", "word");
    getSelection().modify("extend", "forward", "word");
  } else show(text, { index: 0, length: text.length });
  setUi({ editing: id });
};

export const stopTyping = () => {
  if (!current) return;
  const { id, element, group, isComposing } = current;
  if (isComposing) save(element.textContent);
  current = null;
  view.editing = null;
  Object.entries(LISTENERS).forEach(([type, listener]) => element.removeEventListener(type, listener));
  element.removeAttribute("contenteditable");
  element.removeAttribute("role");
  element.removeAttribute("aria-label");
  delete element.dataset.typing;
  if (document.activeElement === element) element.blur();
  getSelection().removeAllRanges();
  setUi({ editing: null });
  const node = store.node(id);
  if (!node) return;
  element.replaceChildren(node.layer.text ?? "");
  // A text without words can't be seen or clicked.
  if (!node.instance && !node.layer.text?.trim()) store.commit(remove(store.design, store.tree, [node]), { group, joins: true });
};

// Shows what others changed. While a character is being composed, that has to wait.
const refresh = () => {
  if (!current || current.isComposing) return;
  const node = store.node(current.id);
  if (!node || view.elementOf(current.id) !== current.element) return stopTyping();
  const [shown, text] = [current.element.textContent, node.layer.text ?? ""];
  if (shown === text) return;
  const range = selectedRange();
  show(text, range && transformRange(range, new Delta(textChange(shown, text))));
};
store.watch(refresh);

// Others' changes wait for a character that's being composed.
export const composing = () => {
  if (!current?.isComposing) return null;
  const { element } = current;
  return new Promise((resolve) => {
    element.addEventListener("compositionend", () => queueMicrotask(resolve), { once: true });
    element.addEventListener("blur", () => queueMicrotask(resolve), { once: true });
  });
};
