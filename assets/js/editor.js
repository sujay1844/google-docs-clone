import Delta from "quill-delta";
import Quill from "quill";
import QuillCursors from "quill-cursors";
import { FORMATS, clean, toLink } from "./formats";
import { blockShortcuts } from "./shortcuts";

const Embed = Quill.import("blots/embed");
const Inline = Quill.import("blots/inline");
const CodeBlock = Quill.import("formats/code-block");
const Link = Quill.import("formats/link");
const Table = Quill.import("modules/table");

// Within a line, so that it can be anywhere someone else's edit puts it.
class Divider extends Embed {
  static blotName = "divider";
  static tagName = "span";
  static className = "divider";

  static value() {
    return true;
  }
}

// Quill evens out rows by adding cells. When people edit a table at the same time, their
// browsers would keep doing that for each other's cells. Uneven rows are fine.
class CalmTable extends Table {
  listenBalanceCells() {}
}

Quill.register(
  {
    "modules/cursors": QuillCursors,
    "modules/table": CalmTable,
    "formats/divider": Divider,
  },
  true, // Without a warning about replacing the table module
);
Link.sanitize = toLink;
// Someone can format text while someone else makes it a code block. Dropping the format
// or image here would leave this editor with another document than everyone else.
CodeBlock.allowedChildren.push(Inline, Embed);
// Quill would store the language "true" for a line that already is a code block.
const formatCodeBlock = CodeBlock.prototype.format;
CodeBlock.prototype.format = function (name, value) {
  formatCodeBlock.call(this, name, name === "code-block" && value ? "plain" : value);
};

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
    uploader: { mimetypes: [] },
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

export { quill };
