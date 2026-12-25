import { actions } from "./actions.js";
import { rectOf, stage, store, ui } from "./canvas.js";
import { hitAt } from "./pointer.js";
import { canHold, insertAt, setAll } from "./edits.js";
import { contains } from "./geometry.js";
import { isFlow, layoutOf } from "./style.js";
import { IMAGE_TYPES, showMessage, uploadAll } from "../upload.js";

const MAX_START = 480; // How large a picture is when it's added
const SHIFT = 24;

const input = document.getElementById("picture-file");
let onChosen = null;

// Asks for pictures and uploads them.
export const choosePicture = (callback) => {
  onChosen = callback;
  input.multiple = callback === addPictures;
  input.click();
};

const upload = async (files, callback) => {
  try {
    const pictures = await uploadAll(files);
    if (!ui.canEdit) throw new Error("You can't edit this design any more");
    callback(pictures);
    showMessage("");
  } catch (error) {
    showMessage(error.message, 6);
  }
};
input.addEventListener("change", () => {
  const files = [...input.files];
  input.value = "";
  if (files.length > 0) upload(files, onChosen);
});

// Only a place for a picture has a color.
const withPicture = ({ url }) => ({ image: url, fill: null, gradient: null });

// For what's selected now, whatever is by the time that the picture is uploaded
export const usePicture = (ids) =>
  choosePicture(([picture]) => store.commit(setAll(ids.map((id) => store.node(id)).filter(Boolean), withPicture(picture))));

const layersOf = (pictures) =>
  pictures.map(({ url, width, height }, i) => {
    const scale = Math.min(1, MAX_START / Math.max(width, height));
    return { type: "image", image: url, w: Math.round(width * scale), h: Math.round(height * scale), dx: i * SHIFT, dy: i * SHIFT };
  });

const addPictures = (pictures) => {
  const layers = layersOf(pictures);
  actions.addCopies(layers, layers[0]);
};
export const uploadAndAdd = (files) => upload(files, addPictures);
document.getElementById("add-picture").addEventListener("click", () => {
  const places = store.selected.filter(({ layer }) => layer.type === "image" && !layer.image);
  if (places.length > 0) usePicture(places.map(({ id }) => id));
  else choosePicture(addPictures);
});

/// Dropping files on the canvas. On a picture, a file replaces it.

const picturesIn = ({ dataTransfer }) => [...(dataTransfer?.files ?? [])].filter(({ type }) => IMAGE_TYPES.includes(type));

const dropAt = (event, pictures) => {
  const hit = hitAt(event);
  if (hit?.layer.type === "image" && pictures.length === 1) return store.commit(setAll([hit], withPicture(pictures[0])), { select: [hit.id] });
  const at = stage.toCanvas(event);
  const page = store.tree.roots.find((node) => canHold(node) && !node.layer.hidden && contains(rectOf(node.id), at)) ?? null;
  const box = page && rectOf(page.id);
  const layers = layersOf(pictures).map(({ dx, dy, ...layer }) =>
    page && isFlow(layoutOf(page.layer))
      ? layer
      : { ...layer, x: Math.round(at.x - (box?.left ?? 0) - layer.w / 2 + dx), y: Math.round(at.y - (box?.top ?? 0) - layer.h / 2 + dy) },
  );
  const siblings = page?.children ?? store.tree.roots;
  const { change, ids } = insertAt(store.design, layers, page, siblings.length, siblings);
  store.commit(change, { select: ids });
};

// Without this, a browser opens a file that's dropped a little next to the canvas.
addEventListener("dragover", (event) => event.preventDefault());
addEventListener("drop", (event) => {
  event.preventDefault();
  if (!ui.canEdit || !stage.element.contains(event.target)) return;
  const files = picturesIn(event);
  if (files.length > 0) upload(files, (pictures) => dropAt(event, pictures));
  else if (event.dataTransfer?.files.length > 0) showMessage("Only PNG, JPEG, GIF and WebP pictures work", 6);
});
