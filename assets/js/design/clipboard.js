import { actions } from "./actions.js";
import { rectOfAll, rectOf, store, ui } from "./canvas.js";
import { highest, inTreeOrder, toCopy } from "./edits.js";
import { uploadAndAdd } from "./pictures.js";
import { isTypingIn } from "./pointer.js";
import { isPage } from "./tree.js";
import { IMAGE_TYPES } from "../upload.js";

const TYPE = "application/x-design-layers";
const MAX_TEXT = 10_000;

const textIn = (copy) => [copy.type === "text" ? copy.text : null, ...(copy.children ?? []).map(textIn)].filter(Boolean).join("\n");

const copySelected = () => {
  const nodes = inTreeOrder(store.tree, highest(store.selected));
  if (nodes.length === 0) return null;
  const outer = rectOfAll(nodes);
  const copies = nodes.map((node) => {
    const { left, top, right, bottom } = rectOf(node.id) ?? outer;
    return {
      ...toCopy(node, store.tree),
      copyOf: node.id,
      isPage: isPage(node),
      // Where it is from the others, for when it goes somewhere without a layout
      dx: Math.round(left - outer.left),
      dy: Math.round(top - outer.top),
      ...(node.layer.sw === "fill" && { copiedWidth: right - left }),
      ...(node.layer.sh === "fill" && { copiedHeight: bottom - top }),
    };
  });
  return { copies, size: { w: outer.right - outer.left, h: outer.bottom - outer.top } };
};

const isElsewhere = (event) => event.defaultPrevented || isTypingIn(event.target) || document.querySelector("dialog[open]") || !getSelection().isCollapsed;

const copy = (event) => {
  if (isElsewhere(event)) return false;
  const copied = copySelected();
  if (!copied) return false;
  event.preventDefault();
  event.clipboardData.setData(TYPE, JSON.stringify(copied));
  event.clipboardData.setData("text/plain", copied.copies.map(textIn).filter(Boolean).join("\n"));
  return true;
};
document.addEventListener("copy", copy);
document.addEventListener("cut", (event) => ui.canEdit && copy(event) && actions.remove());

document.addEventListener("paste", (event) => {
  if (!ui.canEdit || isElsewhere(event)) return;
  const { clipboardData } = event;
  const layers = clipboardData.getData(TYPE);
  const files = [...clipboardData.files].filter(({ type }) => IMAGE_TYPES.includes(type));
  const text = clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replaceAll("\0", "").trim().slice(0, MAX_TEXT).toWellFormed();
  if (!layers && files.length === 0 && !text) return;
  event.preventDefault();
  if (layers) {
    const { copies, size } = JSON.parse(layers);
    actions.paste(copies, size);
  } else if (files.length > 0) uploadAndAdd(files);
  else {
    const isLong = text.length > 60 || text.includes("\n");
    const layer = { type: "text", text, sh: "hug", ...(isLong ? { w: 400 } : { sw: "hug" }) };
    actions.addCopies([layer], { w: isLong ? 400 : text.length * 8, h: 24 });
  }
});

// For the menu. Pasting from there isn't possible in every browser.
export const copyFromMenu = (command) => document.execCommand(command);
