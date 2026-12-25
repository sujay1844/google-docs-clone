import Delta from "quill-delta";
import { composed } from "./quill";
import { transformRange } from "./sync";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_SIDE = 2000;
const KEEP_BYTES = 1_000_000; // Smaller files are kept as they are
const MAX_BYTES = 5_000_000;

const message = document.getElementById("message");
const tools = document.getElementById("image-tools");
const csrfToken = document.querySelector("meta[name=csrf-token]").content;
let hideTimer = null;
let uploads = 0;

const show = (text, seconds) => {
  clearTimeout(hideTimer);
  message.textContent = text;
  message.hidden = !text;
  if (seconds) hideTimer = setTimeout(show, seconds * 1000, "");
};

if (!message.hidden) show(message.textContent, 6);

const toBlob = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));

// Photos from phones are a lot larger than what fits on a page.
const shrink = async (file) => {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const isAnimated = file.type === "image/gif";
  if (isAnimated || (scale === 1 && file.size <= KEEP_BYTES)) return { blob: file, width, height };

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let blob = await toBlob(canvas, file.type === "image/jpeg" ? file.type : "image/png");
  if (blob.size > MAX_BYTES) {
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "white"; // JPEG has no transparency
    context.fillRect(0, 0, canvas.width, canvas.height);
    blob = await toBlob(canvas, "image/jpeg");
  }
  return { blob, width: canvas.width, height: canvas.height };
};

const upload = async (file) => {
  const picture = await shrink(file).catch(() => {
    throw new Error("That picture can't be read");
  });
  const body = new FormData();
  body.append("image", picture.blob);
  body.append("width", picture.width);
  body.append("height", picture.height);
  const response = await fetch(`/document/${encodeURIComponent(window.props.document_id)}/images`, {
    method: "POST",
    headers: { "x-csrf-token": csrfToken },
    body,
  }).catch(() => {
    throw new Error("Adding a picture needs a connection");
  });
  const { url, error } = await response.json().catch(() => ({}));
  if (!url) throw new Error(error ?? "That picture couldn't be uploaded");
  return url;
};

// Quill calls this with pictures that were pasted, dropped or chosen.
export async function insertImages(range, files) {
  const { quill } = this;
  // People go on typing while a picture is uploaded.
  const follow = (delta) => (range = transformRange(range, delta));
  quill.on("text-change", follow);
  uploads++;
  show(files.length > 1 ? "Uploading pictures…" : "Uploading picture…");
  try {
    const urls = await Promise.all(files.map(upload));
    await composed(quill);
    if (!quill.isEnabled()) throw new Error("You can't edit this document any more");
    const pictures = urls.reduce((delta, image) => delta.insert({ image }), new Delta().retain(range.index));
    quill.updateContents(pictures.delete(range.length), "user");
    quill.setSelection(range.index + urls.length, "user");
    show("");
  } catch (error) {
    show(error.message, 6);
  } finally {
    uploads--;
    quill.off("text-change", follow);
  }
}

addEventListener("beforeunload", (event) => uploads > 0 && event.preventDefault());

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
