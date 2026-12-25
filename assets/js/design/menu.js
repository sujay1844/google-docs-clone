import { actions } from "./actions.js";
import { copyFromMenu } from "./clipboard.js";
import { store, ui } from "./canvas.js";
import { h } from "./dom.js";
import { addAndNamePage, startRenaming } from "./layers.js";
import { onMenu } from "./pointer.js";
import { isFlow, layoutOf } from "./style.js";
import { isPage } from "./tree.js";

const menu = document.getElementById("context-menu");
const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
const keys = (text) => (isMac ? text.replace("Ctrl+", "⌘").replace("Shift+", "⇧").replace("Alt+", "⌥") : text);

const every = (test) => store.selected.length > 0 && store.selected.every(test);
const isOwn = (node) => !node.instance;

// What can be done with what's selected, in groups
const items = () => {
  const { selected } = store;
  const [node] = selected;
  const isOne = selected.length === 1;
  const canGroup = every((node) => isOwn(node) && !isPage(node) && !node.layer.locked);
  // In a layout, the order is where things are and not what's in front.
  const canStack = canGroup && every(({ parent }) => !parent || !isFlow(layoutOf(parent.layer)));
  return [
    [
      every(isOwn) && ["Copy", () => copyFromMenu("copy"), "Ctrl+C"],
      every(isOwn) && ["Duplicate", actions.duplicate, "Ctrl+D"],
      every(({ layer }) => !layer.locked) && [every(isOwn) ? "Delete" : "Hide in this copy", actions.remove, "Del"],
    ],
    [
      canGroup && ["Group", actions.group, "Ctrl+G"],
      canGroup && every((node) => node.layer.type === "frame" && !node.of && !node.layer.part && node.children.length > 0) && ["Ungroup", actions.ungroup, "Ctrl+Shift+G"],
      canGroup && !every((node) => node.of || node.layer.part) && ["Make reusable", actions.makePart, "Ctrl+Alt+K"],
      isOne && node.layer.part && ["Add a copy of this part", () => actions.usePart(node.id)],
      every((node) => node.of && isOwn(node)) && ["Make separate from its part", actions.detach, "Ctrl+Alt+B"],
    ],
    [
      canStack && ["Bring to front", actions.toFront],
      canStack && ["Bring forward", actions.forward, "Ctrl+]"],
      canStack && ["Send backward", actions.backward, "Ctrl+["],
      canStack && ["Send to back", actions.toBack],
    ],
    [
      isOne && isOwn(node) && ["Rename", () => startRenaming(node.id)],
      every(isOwn) && [every(({ layer }) => layer.locked) ? "Unlock" : "Lock", () => actions.toggle("locked")],
      selected.length > 0 && [every(({ layer }) => layer.hidden) ? "Show" : "Hide", () => actions.toggle("hidden")],
    ],
    selected.length === 0 && [
      ["Select everything", actions.selectAll, "Ctrl+A"],
      ["Show everything", actions.showAll, "Shift+1"],
      ["Add page", addAndNamePage],
    ],
  ]
    .map((group) => (group || []).filter(Boolean))
    .filter((group) => group.length > 0);
};

const close = () => {
  menu.hidden = true;
  menu.replaceChildren();
};

const open = ({ clientX, clientY }) => {
  if (!ui.canEdit) return;
  const groups = items().map((group) =>
    h("div", { role: "group" }, ...group.map(([label, action, key]) =>
      h("button", {
        type: "button", role: "menuitem", className: "menu-item",
        onClick: () => {
          close();
          action();
        },
      }, h("span", {}, label), key && h("kbd", {}, keys(key))),
    )),
  );
  menu.replaceChildren(...groups);
  menu.hidden = false;
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(Math.min(clientX, innerWidth - width - 8), 8)}px`;
  menu.style.top = `${Math.max(Math.min(clientY, innerHeight - height - 8), 8)}px`;
  menu.focus({ preventScroll: true });
};
onMenu(open);
export const openMenu = open;

menu.addEventListener("contextmenu", (event) => event.preventDefault());
menu.addEventListener("keydown", (event) => {
  const buttons = [...menu.querySelectorAll("button")];
  const index = buttons.indexOf(document.activeElement);
  if (event.key === "ArrowDown") buttons[(index + 1) % buttons.length].focus();
  else if (event.key === "ArrowUp") buttons.at(Math.max(index, 0) - 1).focus();
  else if (event.key === "Escape" || event.key === "Tab") close();
  else return;
  event.preventDefault();
  event.stopPropagation();
});
addEventListener("pointerdown", (event) => !menu.contains(event.target) && close(), true);
addEventListener("blur", close);
addEventListener("resize", close);
