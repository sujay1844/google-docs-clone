import { cancelGesture, isBusy, isControl, isTypingIn } from "./pointer.js";
import { actions } from "./actions.js";
import { setUi, stage, store, ui } from "./canvas.js";
import { startTyping } from "./text_editing.js";

const TOOLS = { v: "select", h: "hand", f: "frame", t: "text", r: "rect", o: "ellipse", c: "comment" };
const STEPS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const CONTROL_KEYS = ["Enter", "Tab", ...Object.keys(STEPS)]; // What buttons and sliders use themselves

// Shortcuts with Ctrl or Cmd. "S-" is with Shift, "A-" with Alt.
const COMMANDS = {
  z: actions.undo, "S-z": actions.redo, y: actions.redo,
  d: actions.duplicate, a: actions.selectAll,
  g: actions.group, "S-g": actions.ungroup,
  "]": actions.forward, "[": actions.backward,
  "A-k": actions.makePart, "A-b": actions.detach,
  "=": () => stage.zoomTo(stage.zoom * 1.25), "+": () => stage.zoomTo(stage.zoom * 1.25), "S-+": () => stage.zoomTo(stage.zoom * 1.25),
  "-": () => stage.zoomTo(stage.zoom / 1.25), 0: () => stage.zoomTo(1),
};
const VIEWER_COMMANDS = ["=", "+", "S-+", "-", "0"];

const openSelected = () => {
  const [node] = store.selected;
  if (!node) return;
  if (node.layer.type === "text") startTyping(node.id);
  else if (node.children.length > 0) store.select(node.children.map(({ id }) => id));
};

const leave = () => {
  if (cancelGesture()) return;
  if (ui.tool !== "select") return setUi({ tool: "select" });
  const parents = store.selected.map(({ parent }) => parent?.id).filter(Boolean);
  store.select(parents);
};

const press = (event) => {
  const { key, shiftKey, altKey } = event;
  if (event.metaKey || event.ctrlKey) {
    // With Alt, a Mac types other letters.
    const letter = altKey ? event.code.replace(/^Key/, "").toLowerCase() : key.toLowerCase();
    const name = `${shiftKey ? "S-" : ""}${altKey ? "A-" : ""}${letter}`;
    const command = (ui.canEdit || VIEWER_COMMANDS.includes(name)) && COMMANDS[name];
    if (!command) return false;
    command();
    return true;
  }
  if (altKey) return false;
  if (key === "Escape") leave();
  else if (shiftKey && event.code === "Digit1") actions.showAll();
  else if (shiftKey && event.code === "Digit2") actions.showSelected();
  else if (!shiftKey && TOOLS[key.toLowerCase()]) {
    const tool = TOOLS[key.toLowerCase()];
    if (!ui.canEdit && !["select", "hand", "comment"].includes(tool)) return false;
    setUi({ tool });
  } else if (!ui.canEdit) return false;
  else if (key === "Enter") openSelected();
  else if (key === "Tab" && store.selection.length > 0) actions.selectNext(shiftKey ? -1 : 1);
  else if (key === "Delete" || key === "Backspace") actions.remove();
  else if (STEPS[key]) {
    if (store.selection.length === 0) return false;
    const [x, y] = STEPS[key];
    actions.nudge(x * (shiftKey ? 10 : 1), y * (shiftKey ? 10 : 1));
  } else return false;
  return true;
};

addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || isTypingIn(event.target)) return;
  if (document.querySelector("dialog[open]")) return;
  const isCommand = event.metaKey || event.ctrlKey;
  if (!isCommand && isControl(event.target) && (event.target.matches("select") || CONTROL_KEYS.includes(event.key))) return;
  if (event.key === "Escape" && document.querySelector("details[open]")) return;
  if (isBusy() && event.key !== "Escape") return;
  if (press(event)) event.preventDefault();
});
