import Delta from "quill-delta";
import { FORMATS, clean } from "./formats";
import { IMAGE_TYPES, insertImages, startImageTools } from "./images";
import Quill from "./quill";
import { blockShortcuts } from "./shortcuts";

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

quill.theme.tooltip.textbox.dataset.link = "example.com";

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
