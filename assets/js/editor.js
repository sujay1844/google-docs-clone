import Delta from "quill-delta";
import { FORMATS, clean } from "./formats";
import { insertImages, startImageTools } from "./images";
import Quill from "./quill";
import { blockShortcuts } from "./shortcuts";
import { IMAGE_TYPES } from "./upload";

const insertDivider = () => {
  const { index } = quill.getSelection(true);
  const before = quill.getLine(index)[1] === 0 ? "" : "\n";
  quill.updateContents(
    new Delta().retain(index).insert(before).insert({ divider: true }).insert("\n"),
    "user",
  );
  quill.setSelection(index + before.length + 2, "user");
};

const quill = new Quill("#editor", {
  theme: "snow",
  placeholder: "Start typing, or try # for a heading and - for a list",
  formats: FORMATS,
  modules: {
    toolbar: {
      container: "#toolbar",
      handlers: {
        undo: () => quill.history.undo(),
        redo: () => quill.history.redo(),
        divider: insertDivider,
        link: (value) => {
          if (!value) return quill.format("link", false, "user");
          const range = quill.getSelection(true);
          const text = quill.getText(range);
          quill.theme.tooltip.edit("link", /^\S+\.\S+$/.test(text) ? text : "");
        },
        table: () => {
          quill.focus();
          quill.getModule("table").insertTable(3, 3);
        },
      },
    },
    // Undo only what this person did, not what others typed since.
    history: { userOnly: true },
    keyboard: { bindings: blockShortcuts },
    clipboard: { matchers: [[Node.ELEMENT_NODE, (_node, delta) => clean(delta)]] },
    uploader: { mimetypes: IMAGE_TYPES, handler: insertImages },
    table: true,
    cursors: { selectionChangeSource: null },
  },
});

const { tooltip } = quill.theme;
tooltip.textbox.dataset.link = "example.com";
// Without selected text, a link shows its address.
const saveLink = tooltip.save.bind(tooltip);
tooltip.save = () => {
  if (tooltip.linkRange || quill.selection.savedRange.length > 0) return saveLink();
  const address = tooltip.textbox.value.trim();
  tooltip.cancel();
  if (!address) return;
  const { index } = quill.getSelection(true);
  quill.insertText(index, address, "link", address, "user");
  quill.setSelection(index + address.length, "user");
};
document.querySelectorAll("#toolbar select").forEach((select) => {
  select.previousElementSibling.querySelector(".ql-picker-label").title = select.getAttribute("aria-label");
});

const table = quill.getModule("table");
const tableTools = document.getElementById("table-tools");
tableTools.addEventListener("click", ({ target }) => {
  const action = target.closest("button")?.value;
  if (!action) return;
  quill.focus();
  table[action]();
});
quill.on("editor-change", () => {
  const range = quill.getSelection();
  tableTools.hidden = !range || !quill.getFormat(range).table;
});

startImageTools(quill);

export { quill };
