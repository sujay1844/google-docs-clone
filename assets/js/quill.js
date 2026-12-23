import Quill from "quill";
import QuillCursors from "quill-cursors";

Quill.register("modules/cursors", QuillCursors);

const Delta = Quill.import("delta");

const quill = new Quill("#editor", {
  theme: "bubble",
  // Documents are stored as plain text, so formatting and embeds are disabled.
  formats: [],
  modules: {
    toolbar: [],
    cursors: { selectionChangeSource: null },
  },
});

export { quill, Delta };
