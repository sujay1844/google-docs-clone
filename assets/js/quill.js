import Quill from "quill";

const Delta = Quill.import("delta");

const quill = new Quill("#editor", {
  theme: "bubble",
  // Documents are stored as plain text, so formatting and embeds are disabled.
  formats: [],
  modules: {
    toolbar: [],
  },
});

export { quill, Delta };
