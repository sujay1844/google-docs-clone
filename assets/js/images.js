import Delta from "quill-delta";
import { composed } from "./quill";
import { transformRange } from "./sync";
import { showMessage, uploadAll } from "./upload";

const tools = document.getElementById("image-tools");

// Quill calls this with pictures that were pasted, dropped or chosen.
export async function insertImages(range, files) {
  const { quill } = this;
  // People go on typing while a picture is uploaded.
  const follow = (delta) => (range = transformRange(range, delta));
  quill.on("text-change", follow);
  try {
    const urls = (await uploadAll(files)).map(({ url }) => url);
    await composed(quill);
    if (!quill.isEnabled()) throw new Error("You can't edit this document any more");
    const pictures = urls.reduce((delta, image) => delta.insert({ image }), new Delta().retain(range.index));
    quill.updateContents(pictures.delete(range.length), "user");
    quill.setSelection(range.index + urls.length, "user");
    showMessage("");
  } catch (error) {
    showMessage(error.message, 6);
  } finally {
    quill.off("text-change", follow);
  }
}

export const startImageTools = (quill) => {
  const selected = () => {
    const range = quill.isEnabled() && quill.getSelection();
    if (!range || range.length !== 1) return null;
    const { ops } = quill.getContents(range.index, 1);
    return ops[0]?.insert?.image ? { index: range.index, attributes: ops[0].attributes ?? {} } : null;
  };

  quill.root.addEventListener("click", ({ target }) => {
    const blot = target.tagName === "IMG" && quill.constructor.find(target);
    if (blot) quill.setSelection(blot.offset(quill.scroll), 1, "user");
  });
  quill.on("editor-change", () => {
    const image = selected();
    tools.hidden = !image;
    if (!image) return;
    tools.querySelectorAll("[data-width]").forEach((button) =>
      button.setAttribute("aria-pressed", button.dataset.width === (image.attributes.width ?? "")),
    );
  });
  tools.addEventListener("mousedown", (event) => event.preventDefault()); // Keep the selection
  tools.addEventListener("click", ({ target }) => {
    const button = target.closest("button");
    const image = selected();
    if (!button || !image) return;
    if (button.id === "image-alt") {
      const alt = prompt("Describe the picture for people who can't see it", image.attributes.alt ?? "");
      if (alt !== null) quill.formatText(image.index, 1, { alt: alt.trim().slice(0, 200).toWellFormed() || null }, "user");
    } else quill.formatText(image.index, 1, { width: button.dataset.width || null }, "user");
    quill.setSelection(image.index, 1, "user");
  });
};
