export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_SIDE = 2000;
const KEEP_BYTES = 1_000_000; // Smaller files are kept as they are
const MAX_BYTES = 5_000_000;

const message = document.getElementById("message");
const csrfToken = document.querySelector("meta[name=csrf-token]").content;
let hideTimer = null;
let uploads = 0;

export const showMessage = (text, seconds) => {
  clearTimeout(hideTimer);
  message.textContent = text;
  message.hidden = !text;
  if (seconds) hideTimer = setTimeout(showMessage, seconds * 1000, "");
};

if (!message.hidden) showMessage(message.textContent, 6);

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
  return { url, width: picture.width, height: picture.height };
};

// Gives the address and the size of each picture.
export const uploadAll = async (files) => {
  uploads++;
  showMessage(files.length > 1 ? "Uploading pictures…" : "Uploading picture…");
  try {
    return await Promise.all(files.map(upload));
  } finally {
    uploads--;
  }
};

addEventListener("beforeunload", (event) => uploads > 0 && event.preventDefault());
