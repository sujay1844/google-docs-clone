import Quill from "quill";
import QuillCursors from "quill-cursors";
import { toLink } from "./formats";

const Embed = Quill.import("blots/embed");
const Inline = Quill.import("blots/inline");
const CodeBlock = Quill.import("formats/code-block");
const Link = Quill.import("formats/link");
const Table = Quill.import("modules/table");
const Toolbar = Quill.import("modules/toolbar");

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

// The list of text styles also has the kinds of lines that aren't headings.
const STYLES = ["header", "blockquote", "code-block"];
class StyleToolbar extends Toolbar {
  constructor(quill, options) {
    super(quill, options);
    this.addHandler("header", (value) => {
      if (Number(value)) return quill.format("header", value, "user");
      if (value) return quill.format(value, true, "user");
      const formats = quill.getFormat();
      STYLES.filter((style) => formats[style]).forEach((style) => quill.format(style, false, "user"));
    });
  }

  update(range) {
    super.update(range);
    const formats = range ? this.quill.getFormat(range) : {};
    const style = STYLES.slice(1).find((name) => formats[name]);
    if (style) this.container.querySelector("select.ql-header").value = style;
  }
}

Quill.register(
  {
    "modules/toolbar": StyleToolbar,
    "modules/cursors": QuillCursors,
    "modules/table": CalmTable,
    "formats/divider": Divider,
  },
  true, // Without a warning about replacing modules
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

// Changing the document while someone composes a character, like in Japanese or with an
// accent, makes Quill mix up both edits.
export const composed = async (quill) => {
  if (quill.composition.isComposing) await new Promise((resolve) => quill.once("composition-end", resolve));
};

export default Quill;
