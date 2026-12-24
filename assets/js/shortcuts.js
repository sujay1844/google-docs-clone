import Delta from "quill-delta";

// Markdown while typing: "# " makes a heading, "**bold**" makes bold text.
// Undo right after gives back what was typed. Quill itself does this for lists.
const lineShortcut = (prefix, toAttributes) => ({
  key: " ",
  collapsed: true,
  format: { "code-block": false, table: false },
  prefix,
  handler({ index }, context) {
    const { quill } = this;
    const [line, offset] = quill.getLine(index);
    if (offset > context.prefix.length) return true;

    quill.insertText(index, " ", "user");
    quill.history.cutoff();
    quill.updateContents(
      new Delta()
        .retain(index - offset)
        .delete(offset + 1)
        .retain(line.length() - 2 - offset)
        .retain(1, toAttributes(context.prefix)),
      "user",
    );
    quill.history.cutoff();
    quill.setSelection(index - offset, "silent");
    return false;
  },
});

export const blockShortcuts = {
  heading: lineShortcut(/^#{1,6}$/, ({ length }) => ({ header: length })),
  quote: lineShortcut(/^>$/, () => ({ blockquote: true })),
  codeBlock: lineShortcut(/^```$/, () => ({ "code-block": "plain" })),
  divider: {
    key: "Enter",
    collapsed: true,
    format: { "code-block": false, table: false },
    prefix: /^---$/,
    suffix: /^$/,
    handler({ index }) {
      this.quill.insertText(index, "\n", "user");
      this.quill.history.cutoff();
      this.quill.updateContents(
        new Delta().retain(index - 3).delete(3).insert({ divider: true }),
        "user",
      );
      this.quill.setSelection(index - 1, "silent");
      return false;
    },
  },
};

const INLINE = [
  { pattern: /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, marks: 2, attributes: { bold: true } },
  { pattern: /(?<![*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, marks: 1, attributes: { italic: true } },
  { pattern: /(?<![_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, marks: 1, attributes: { italic: true } },
  { pattern: /~~([^~\s](?:[^~]*[^~\s])?)~~$/, marks: 2, attributes: { strike: true } },
  { pattern: /`([^`]+)`$/, marks: 1, attributes: { code: true } },
];
const CLOSING = ["*", "_", "~", "`"];

export const watchInlineShortcuts = (quill) =>
  quill.on("text-change", (delta, _old, source) => {
    if (source !== "user" || !CLOSING.includes(delta.ops.at(-1)?.insert)) return;
    const index = delta.length();
    // Wait until everyone who listens has seen the typed character.
    queueMicrotask(() => {
      const [line, offset] = quill.getLine(index);
      const format = quill.getFormat(index);
      if (!line || format["code-block"] || format.code) return;
      const text = quill.getText(index - offset, offset);
      if (text.length !== offset) return; // There is an image in the line

      for (const { pattern, marks, attributes } of INLINE) {
        const match = pattern.exec(text);
        if (!match) continue;
        quill.history.cutoff();
        quill.updateContents(
          new Delta()
            .retain(index - match[0].length)
            .delete(marks)
            .retain(match[1].length, attributes)
            .delete(marks),
          "user",
        );
        quill.history.cutoff();
        quill.setSelection(index - 2 * marks, "silent");
        Object.keys(attributes).forEach((name) => quill.format(name, false, "user"));
        return;
      }
    });
  });
