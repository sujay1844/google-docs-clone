import "phoenix_html";
import { allowEditing, canEdit, watchAccess } from "./access";
import "./menus";
import "./offline";
import { openSession } from "./session";
import "./share";
import { actions } from "./design/actions";
import { setUi, stage, store, ui, watchUi } from "./design/canvas";
import { designType } from "./design/change";
import "./design/clipboard";
import { receiveThreads, setCommentRole, startComments } from "./design/comments";
import "./design/insert";
import "./design/layers";
import "./design/menu";
import { sendCursor, startOthers } from "./design/others";
import "./design/pictures";
import "./design/preview";
import { startPublishing } from "./design/publish";
import "./design/settings";
import "./design/shortcuts";
import { cancelGesture } from "./design/pointer";
import { composing, stopTyping } from "./design/text_editing";

const editingTools = document.querySelectorAll("#tools [data-tool]:not([data-tool=select], [data-tool=comment]), #add-picture, #open-insert, #steps");
const root = document.getElementById("design");

watchAccess(({ role, canEdit, isEnabled }) => {
  store.isLocked = !isEnabled;
  if (!isEnabled) {
    stopTyping();
    cancelGesture();
  }
  setUi({ canEdit: isEnabled, ...(!isEnabled && { tool: "select" }) });
  editingTools.forEach((tool) => (tool.hidden = !isEnabled));
  root.classList.toggle("view-only", !canEdit);
  setCommentRole(role);
  if (!isEnabled && role) store.select([]);
  if (!role) store.load({});
});

const session = await openSession({
  type: designType,
  load: (design) => store.load(design),
  contents: () => store.design,
  apply: (change) => store.receive(change),
  busy: composing,
  onOperation: () => {},
  onSaved: sendCursor,
  onSynced: ({ threads }) => receiveThreads(threads),
});
store.onCommit = (change) => {
  session.sync.add(change);
  session.onEdit();
};
startOthers(session);
startComments();
startPublishing(session);
allowEditing();
session.connect();

// The same place as before, when this page is loaded again
const key = `view-${window.props.document_id}`;
const before = JSON.parse(sessionStorage.getItem(key) ?? "null");
if (before) {
  Object.assign(stage, before);
  stage.changed();
} else document.fonts.ready.then(actions.showStart);
addEventListener("pagehide", () => {
  const { x, y, zoom } = stage;
  sessionStorage.setItem(key, JSON.stringify({ x, y, zoom }));
});

/// Tools and zooming

const tools = document.querySelectorAll("#tools [data-tool]");
tools.forEach((button) =>
  button.addEventListener("click", () => {
    setUi({ tool: button.dataset.tool });
    button.blur(); // The next key is a shortcut again
  }),
);
watchUi(() => {
  const { tool } = ui;
  tools.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.tool === tool)));
  stage.element.dataset.tool = canEdit() || tool === "comment" ? tool : "hand";
});

const zoom = document.getElementById("zoom");
stage.watch(() => (zoom.querySelector("[data-zoom=all]").textContent = `${Math.round(stage.zoom * 100)}%`));
stage.changed();
zoom.addEventListener("click", ({ target }) => {
  const how = target.closest("button")?.dataset.zoom;
  document.activeElement.blur();
  if (how === "in") stage.zoomTo(stage.zoom * 1.25);
  else if (how === "out") stage.zoomTo(stage.zoom / 1.25);
  else if (how === "all") actions.showAll();
});

const [undo, redo] = ["undo", "redo"].map((name) => document.getElementById(name));
[[undo, actions.undo], [redo, actions.redo]].forEach(([button, action]) =>
  button.addEventListener("click", () => {
    action();
    button.blur();
  }),
);
store.watch(() => {
  undo.disabled = store.undos.length === 0;
  redo.disabled = store.redos.length === 0;
});

// On a small screen, the panels open over the canvas.
const panelButtons = [...document.querySelectorAll("[data-panel]")];
panelButtons.forEach((button) =>
  button.addEventListener("click", () => {
    panelButtons.forEach((other) => {
      const isOpen = other === button && !document.getElementById(other.dataset.panel).classList.contains("open");
      document.getElementById(other.dataset.panel).classList.toggle("open", isOpen);
      other.setAttribute("aria-expanded", String(isOpen));
    });
  }),
);

// For the browser tests and debugging.
window.design = { store, stage };
