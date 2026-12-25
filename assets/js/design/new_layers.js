const GRAY = "#cbd5e1";

// Layers the way they start out. Text is as wide as its words, unless someone drew a box.
const LAYERS = {
  frame: { type: "frame", w: 320, h: 240, fill: "#ffffff" },
  page: { type: "frame", name: "Page", w: 1280, h: 800, fill: "#ffffff", clip: true, stack: "tablet" },
  text: { type: "text", text: "", sh: "hug" },
  rect: { type: "rect", w: 100, h: 100, fill: GRAY },
  ellipse: { type: "ellipse", w: 100, h: 100, fill: GRAY },
};

// Frames on the canvas are pages.
export const newLayer = (type, { isSized = false, onCanvas = false } = {}) => {
  const layer = LAYERS[type === "frame" && onCanvas ? "page" : type];
  return type === "text" && !isSized ? { ...layer, sw: "hug" } : layer;
};
