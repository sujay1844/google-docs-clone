import theme from "../../../lib/google_docs_clone/design/theme.json" with { type: "json" };

// How a layer looks on a web page: here while people edit it, and the same on published
// pages, which style.ex writes. What changes on small screens is in design.css.
export const TEXT = { font: "inter", size: 16, weight: 400, color: "#0f172a", textAlign: "left", lineHeight: 1.4, spacing: 0 };
export { theme };

const PAGE_PADDING = 20; // On phones
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" };

const number = (value) => String(Math.round(value * 100) / 100 + 0);
const px = (value) => `${number(value)}px`;

export const layoutOf = (layer) => (layer.type === "frame" ? (layer.layout ?? "free") : null);
export const isFlow = (layout) => layout === "row" || layout === "column" || layout === "grid";

// `place` is the layout of the frame that a layer is in, or null on the canvas.
export const sizing = (layer, axis, place) => {
  const size = layer[axis === "x" ? "sw" : "sh"] ?? "fixed";
  if (size === "fill" && !isFlow(place)) return "fixed";
  if (size === "hug" && layer.type !== "text" && !isFlow(layoutOf(layer))) return "fixed";
  return size;
};

const AXES = {
  x: { size: "w", pin: "px", start: "left", end: "right", offset: "x", other: "x2", css: "width" },
  y: { size: "h", pin: "py", start: "top", end: "bottom", offset: "y", other: "y2", css: "height" },
};

const position = (layer) => {
  const css = [["position", "absolute"]];
  const shift = [];
  for (const axis of ["x", "y"]) {
    const { pin, start, end, offset, other } = AXES[axis];
    const at = layer[offset] ?? 0;
    const pinned = layer[pin] ?? "start";
    if (pinned === "center") css.push([start, `calc(50% + ${px(at)})`]);
    else css.push([pinned === "end" ? end : start, px(at)]);
    if (pinned === "both") css.push([end, px(layer[other] ?? 0)]);
    shift.push(pinned === "center" ? "-50%" : "0");
  }
  if (shift.includes("-50%")) css.push(["translate", shift.join(" ")]);
  return css;
};

const size = (layer, axis, place) => {
  const { size, pin, css } = AXES[axis];
  if (place === "free" && layer[pin] === "both") return [];
  const kind = sizing(layer, axis, place);
  const isMain = place === (axis === "x" ? "row" : "column");
  if (kind === "fill") {
    if (isMain) return [["flex", "1 1 0"], [`min-${css}`, "0"]];
    return axis === "x" ? [[css, "100%"]] : [["align-self", "stretch"]];
  }
  if (kind === "hug") {
    if (axis === "y") return [];
    if (!isFlow(place)) return [[css, "max-content"]];
    return [[css, "fit-content"], ["max-width", "100%"], ...(isMain ? [["min-width", "0"]] : [])];
  }
  const limit = axis === "x" && isFlow(place) ? [["max-width", "100%"]] : [];
  return [[css, px(layer[size] ?? 100)], ...(isMain ? [["flex", "none"]] : []), ...limit];
};

const arrangement = (layer) => {
  const layout = layoutOf(layer);
  if (!isFlow(layout)) return [];
  const { gap = 0, padX = 0, padY = 0, align = "start", justify = "start" } = layer;
  const css = [["gap", px(gap)], ["padding", `${px(padY)} ${px(padX)}`], ["align-items", ALIGN[align]]];
  if (layout === "grid") {
    css.unshift(["display", "grid"]);
    css.push(["grid-template-columns", `repeat(${layer.columns ?? 2}, minmax(0, 1fr))`]);
  } else {
    css.unshift(["display", "flex"], ["flex-direction", layout]);
    css.push(["justify-content", ALIGN[justify]]);
    if (layer.wrap) css.push(["flex-wrap", "wrap"]);
  }
  if (padX > PAGE_PADDING) css.push(["--phone-pad", px(PAGE_PADDING)]);
  if (layout === "row") css.push(["--stacked-align", ALIGN[justify === "between" ? "start" : justify]]);
  return css;
};

export const phoneSize = (layer) => {
  const { size } = { ...TEXT, ...layer };
  return layer.phoneSize ?? (size > 28 ? Math.round(28 + (size - 28) / 3) : size);
};

const words = (layer) => {
  if (layer.type !== "text") return [];
  const text = { ...TEXT, ...layer };
  const css = [
    ["font-family", theme.fonts[text.font][1]],
    ["font-size", px(text.size)],
    ["font-weight", number(text.weight)],
    ["line-height", number(text.lineHeight)],
    ["color", text.color],
  ];
  if (text.textAlign !== "left") css.push(["text-align", text.textAlign]);
  if (text.spacing) css.push(["letter-spacing", px(text.spacing)]);
  if (phoneSize(layer) !== text.size) css.push(["--phone-size", px(phoneSize(layer))]);
  return css;
};

const look = (layer) => {
  const css = [];
  const { fill, gradient, angle = 180, border, borderWidth = 1, radius, shadow, opacity } = layer;
  if (fill && gradient) css.push(["background", `linear-gradient(${number(angle)}deg, ${fill}, ${gradient})`]);
  else if (fill) css.push(["background", fill]);
  // Unlike a border, an outline doesn't move what's inside.
  if (border && borderWidth) css.push(["outline", `${px(borderWidth)} solid ${border}`], ["outline-offset", px(-borderWidth)]);
  if (layer.type === "ellipse") css.push(["border-radius", "50%"]);
  else if (radius) css.push(["border-radius", px(radius)]);
  if (shadow) css.push(["box-shadow", theme.shadows[shadow]]);
  if (opacity !== undefined && opacity !== 1) css.push(["opacity", number(opacity)]);
  if (layer.type === "frame" && layer.clip) css.push(["overflow", "clip"]);
  if (layer.type === "image" && layer.fit === "contain") css.push(["object-fit", "contain"]);
  return css;
};

// `order` is which one it is from the top, for frames that become a column on small screens.
export const styleOf = (layer, place, order = 0) =>
  [
    ...(place === "free" ? position(layer) : []),
    ...size(layer, "x", place),
    ...size(layer, "y", place),
    ...arrangement(layer),
    ...words(layer),
    ...look(layer),
    ...(place === "free" && order ? [["--order", String(order)]] : []),
  ]
    .map(([name, value]) => `${name}:${value}`)
    .join(";");

export const classesOf = (layer, place) => {
  const layout = layoutOf(layer);
  const classes = ["layer", layer.type];
  if (layout) classes.push(layout);
  if (layout && layout !== "column") {
    const stack = layer.stack ?? (layout === "free" ? "never" : "phone");
    if (stack !== "never") classes.push(`stack-${stack}`);
  }
  if (sizing(layer, "x", place) === "fill") classes.push("fill");
  if (layer.phone === "hide") classes.push("hide-phone");
  if (layer.type === "text" && phoneSize(layer) !== (layer.size ?? TEXT.size)) classes.push("shrink");
  if (isFlow(layout) && layer.padX > PAGE_PADDING) classes.push("narrow");
  return classes.join(" ");
};

// From the top of a frame of this height to the top of a layer in it. Only about right for
// layers that are as high as their text, but that's enough to put them in order.
const topOf = ({ y = 0, h = 0, py }, height) => {
  if (py === "center") return height / 2 + y - h / 2;
  if (py === "end") return height - y - h;
  return y;
};

export const readingOrder = (frame, children) => {
  const places = children.map(({ layer }, index) => ({ index, top: topOf(layer, frame.h ?? 100), left: layer.x ?? 0 }));
  places.sort((a, b) => a.top - b.top || a.left - b.left || a.index - b.index);
  const order = [];
  places.forEach(({ index }, i) => (order[index] = i));
  return order;
};
