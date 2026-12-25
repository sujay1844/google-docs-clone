import { actions } from "./actions.js";
import { rectOf, store, ui, watchUi } from "./canvas.js";
import { h, icon } from "./dom.js";
import { canHave, differences, instancesOf, nameOf, setAll } from "./edits.js";
import { choice, color, number, select, slider, text, toggle } from "./fields.js";
import { height, width } from "./geometry.js";
import { openMenu } from "./menu.js";
import { usePicture } from "./pictures.js";
import { isFlow, layoutOf, phoneSize, sizing, TEXT, theme } from "./style.js";
import { isPage } from "./tree.js";

const panel = document.getElementById("settings");
const usedColors = document.getElementById("used-colors");

/// What there is to set. Every section is for the layers that `fits`, and is shown when
/// that's all of the selected ones.

const SIDES = {
  x: { start: "Left", center: "Center", end: "Right", both: "Left and right" },
  y: { start: "Top", center: "Center", end: "Bottom", both: "Top and bottom" },
};
const isType = (...types) => ({ layer }) => types.includes(layer.type);
const isPlaced = (node) => !node.instance && (!node.parent || !isFlow(layoutOf(node.parent.layer)));
const isInFlow = (node) => !node.instance && node.parent && isFlow(layoutOf(node.parent.layer));
const isPlainFrame = (node) => node.layer.type === "frame" && !node.of && !node.instance;
const placeOf = (node) => (node.parent ? layoutOf(node.parent.layer) : null);
const measured = (axis) => (node) => {
  const box = rectOf(node.id);
  return box ? Math.round(axis === "x" ? width(box) : height(box)) : undefined;
};
const isSizedBy = (axis, kind) => (node) => sizing(node.layer, axis, placeOf(node)) === kind;

const offset = (axis) =>
  number({
    label: axis.toUpperCase(),
    title: axis === "x" ? "Distance from the side" : "Distance from the top or bottom",
    read: ({ layer }) => layer[axis] ?? 0,
    values: (value) => ({ [axis]: Math.round(value) }),
  });
const size = (axis) =>
  number({
    label: axis === "x" ? "W" : "H",
    title: axis === "x" ? "Width" : "Height",
    min: 1,
    read: measured(axis),
    values: (value, { layer }) => {
      const key = axis === "x" ? "px" : "py";
      const isBoth = layer[key] === "both";
      return {
        [axis === "x" ? "w" : "h"]: Math.round(value),
        [axis === "x" ? "sw" : "sh"]: null,
        ...(isBoth && { [key]: null, [`${axis}2`]: null }),
      };
    },
  });
const sizeKind = (axis) =>
  select({
    label: axis === "x" ? "Width" : "Height",
    title: axis === "x" ? "What the width depends on" : "What the height depends on",
    read: (node) => sizing(node.layer, axis, placeOf(node)),
    options: (nodes) => [
      ["fixed", "Fixed"],
      ...(nodes.every((node) => node.layer.type === "text" || isFlow(layoutOf(node.layer))) ? [["hug", "Fit content"]] : []),
      ...(nodes.every(isInFlow) ? [["fill", "Fill space"]] : []),
    ],
    values: (kind, node) => ({
      [axis === "x" ? "sw" : "sh"]: kind === "fixed" ? null : kind,
      ...(kind === "fixed" && { [axis === "x" ? "w" : "h"]: Math.round(measured(axis)(node) ?? 100) }),
    }),
  });
const pinned = (axis) =>
  select({
    label: axis === "x" ? "Stays at" : "",
    title: axis === "x" ? "Which side it stays at when its frame gets wider" : "Which side it stays at when its frame gets higher",
    read: ({ layer }) => layer[axis === "x" ? "px" : "py"] ?? "start",
    options: (nodes) =>
      Object.entries(SIDES[axis]).filter(([side]) => !(axis === "y" && side === "both" && nodes.some(isType("text")))),
    onPick: (nodes, side) => actions.pin(nodes, axis, side),
  });

const plain = (key, fallback, more = {}) => ({
  read: ({ layer }) => layer[key] ?? fallback,
  values: (value) => ({ [key]: value === fallback ? null : value }),
  ...more,
});

const LAYOUTS = [["free", "Free"], ["row", "Row"], ["column", "Column"], ["grid", "Grid"]];
const isWebsite = (value) => /^(https?:\/\/[^\s/]\S*|mailto:[^\s@]+@\S+|tel:\+?\d\S*)$/i.test(value);
const toLink = (value) => {
  if (!value) return { link: null };
  if (isWebsite(value)) return { link: value };
  const guess = /^[^\s@/]+@[^\s@]+\.[^\s@]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
  return /^[^\s]+\.[^\s]+$/.test(value) && isWebsite(guess) ? { link: guess } : null;
};
const linkKind = (link) => (!link ? "none" : link.startsWith("page:") ? link : "website");
const pageOptions = () => store.tree.roots.filter(isPage).map((page) => [`page:${page.id}`, `Page: ${nameOf(page)}`]);

let wantsAddress = null; // Ids of layers that get a website as link, but don't have it yet
const wantsWebsite = (nodes) => wantsAddress === nodes.map(({ id }) => id).join();

const SECTIONS = [
  { title: "Place and size", fits: (node) => !node.instance, fields: [
    { fits: isPlaced, field: offset("x") },
    { fits: isPlaced, field: offset("y") },
    { fits: () => true, field: size("x") },
    { fits: (node) => node.layer.type !== "text", field: size("y") },
    { fits: (node) => isInFlow(node) || node.layer.type === "text" || (node.parent && isFlow(layoutOf(node.layer))), field: sizeKind("x") },
    { fits: (node) => node.layer.type !== "text" && (isInFlow(node) || isFlow(layoutOf(node.layer))), field: sizeKind("y") },
    { fits: (node) => node.parent && isPlaced(node), field: pinned("x") },
    { fits: (node) => node.parent && isPlaced(node), field: pinned("y") },
  ] },
  { title: "Layout", fits: isPlainFrame, fields: [
    { field: choice({ label: "Layout", read: ({ layer }) => layoutOf(layer), options: LAYOUTS, onPick: (nodes, layout) => nodes.forEach((node) => actions.setLayout(store.node(node.id), layout)) }) },
    { fits: ({ layer }) => layoutOf(layer) === "grid", field: number({ label: "Columns", min: 1, max: 24, read: ({ layer }) => layer.columns ?? 2, values: (value) => ({ columns: Math.round(value) }) }) },
    { fits: ({ layer }) => isFlow(layoutOf(layer)), field: number({ label: "Space between", min: 0, max: 2000, ...plain("gap", 0) }) },
    { fits: ({ layer }) => isFlow(layoutOf(layer)), field: number({ label: "At the sides", min: 0, max: 2000, ...plain("padX", 0) }) },
    { fits: ({ layer }) => isFlow(layoutOf(layer)), field: number({ label: "Above and below", min: 0, max: 2000, ...plain("padY", 0) }) },
    { fits: ({ layer }) => layoutOf(layer) === "row", field: select({ label: "Across", ...plain("justify", "start"), options: [["start", "Left"], ["center", "Center"], ["end", "Right"], ["between", "Spread out"]] }) },
    { fits: ({ layer }) => layoutOf(layer) === "row" || layoutOf(layer) === "grid", field: select({ label: "Up and down", ...plain("align", "start"), options: [["start", "Top"], ["center", "Middle"], ["end", "Bottom"]] }) },
    { fits: ({ layer }) => layoutOf(layer) === "column", field: select({ label: "Across", ...plain("align", "start"), options: [["start", "Left"], ["center", "Center"], ["end", "Right"]] }) },
    { fits: ({ layer }) => layoutOf(layer) === "column", field: select({ label: "Up and down", ...plain("justify", "start"), options: [["start", "Top"], ["center", "Middle"], ["end", "Bottom"], ["between", "Spread out"]] }) },
    { fits: ({ layer }) => layoutOf(layer) === "row", field: toggle({ label: "Continue on the next line", ...plain("wrap", false) }) },
    { field: toggle({ label: "Hide what sticks out", ...plain("clip", false) }) },
  ] },
  { title: "Text", fits: isType("text"), fields: [
    { fits: (node) => canHave(node, "font"), field: select({ label: "Font", ...plain("font", TEXT.font), options: Object.entries(theme.fonts).map(([key, [name]]) => [key, name]) }) },
    { fits: (node) => canHave(node, "size"), field: number({ label: "Size", min: 1, max: 1000, ...plain("size", TEXT.size) }) },
    { fits: (node) => canHave(node, "weight"), field: select({ label: "Weight", read: ({ layer }) => String(layer.weight ?? TEXT.weight), values: (value) => ({ weight: Number(value) }), options: [["300", "Light"], ["400", "Normal"], ["500", "Medium"], ["600", "Semibold"], ["700", "Bold"], ["800", "Extra bold"]] }) },
    { fits: (node) => canHave(node, "lineHeight"), field: number({ label: "Line height", min: 0.5, max: 5, step: 0.05, ...plain("lineHeight", TEXT.lineHeight) }) },
    { fits: (node) => canHave(node, "spacing"), field: number({ label: "Letter spacing", min: -20, max: 100, step: 0.1, ...plain("spacing", TEXT.spacing) }) },
    { fits: (node) => canHave(node, "tag"), field: select({ label: "Used as", title: "What this text is, for search engines and screen readers", ...plain("tag", ""), values: (value) => ({ tag: value || null }), options: [["", "Text"], ["h1", "Page title"], ["h2", "Heading"], ["h3", "Small heading"]] }) },
    { fits: (node) => canHave(node, "textAlign"), field: choice({ label: "Lines", ...plain("textAlign", TEXT.textAlign), options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] }) },
    { field: color({ label: "Text color", key: "color", fallback: TEXT.color }) },
  ] },
  { title: "Picture", fits: isType("image"), fields: [
    { field: (nodesOf) => ({ element: h("button", { type: "button", className: "panel-button", onClick: () => usePicture(nodesOf().map(({ id }) => id)) }, "Choose a picture"), update: () => {} }) },
    { field: text({ label: "Description", placeholder: "For people who can't see it", read: ({ layer }) => layer.alt ?? "", values: (value) => ({ alt: value.toWellFormed() || null }) }) },
    { fits: (node) => canHave(node, "fit"), field: choice({ label: "Show", ...plain("fit", "cover"), options: [["cover", "Fill"], ["contain", "Whole picture"]] }) },
  ] },
  { title: "Look", fits: () => true, fields: [
    { fits: ({ layer }) => !layer.image, field: color({ label: "Fill", key: "fill", first: "#e2e8f0" }) },
    { fits: ({ layer }) => !layer.image && layer.fill, field: color({ label: "Second color", key: "gradient", first: "#4f46e5" }) },
    { fits: ({ layer, instance }) => layer.fill && layer.gradient && !instance, field: number({ label: "Angle", min: 0, max: 360, ...plain("angle", 180) }) },
    { fits: (node) => canHave(node, "border"), field: color({ label: "Border", key: "border", first: "#0f172a" }) },
    { fits: ({ layer, instance }) => layer.border && !instance, field: number({ label: "Border width", min: 0, max: 200, ...plain("borderWidth", 1) }) },
    { fits: (node) => canHave(node, "radius") && node.layer.type !== "ellipse", field: number({ label: "Round corners", min: 0, max: 2000, ...plain("radius", 0) }) },
    { fits: (node) => canHave(node, "shadow") && node.layer.type !== "text", field: select({ label: "Shadow", ...plain("shadow", ""), options: [["", "None"], ["small", "Small"], ["medium", "Medium"], ["large", "Large"]] }) },
    { fits: (node) => canHave(node, "opacity"), field: slider({ label: "Opacity", min: 0, max: 1, step: 0.01, ...plain("opacity", 1), format: (value) => `${Math.round(value * 100)}%` }) },
  ] },
  { title: "Link", fits: (node) => node.parent, fields: [
    { field: select({
      label: "Goes to", className: "wide",
      read: (node) => (wantsWebsite(store.selected) ? "website" : linkKind(node.layer.link)),
      options: () => [["none", "Nothing"], ["website", "Website or email"], ...pageOptions()],
      onPick: (nodes, kind) => {
        wantsAddress = kind === "website" ? nodes.map(({ id }) => id).join() : null;
        if (kind === "website") render({ focus: "Address" });
        else store.commit(setAll(nodes, { link: kind === "none" ? null : kind }));
      },
    }) },
    { fits: (node) => wantsWebsite(store.selected) || linkKind(node.layer.link) === "website", field: text({ label: "Address", placeholder: "example.com", read: ({ layer }) => (linkKind(layer.link) === "website" ? layer.link : ""), values: toLink }) },
  ] },
  { title: "On phones", fits: (node) => node.parent && !node.instance, fields: [
    { field: toggle({ label: "Hide", read: ({ layer }) => layer.phone === "hide", values: (isOn) => ({ phone: isOn ? "hide" : null }) }) },
    { fits: isType("text"), field: number({ label: "Text size", min: 1, max: 1000, read: ({ layer }) => phoneSize(layer), values: (value) => ({ phoneSize: value }) }) },
    { fits: (node) => isPlainFrame(node) && layoutOf(node.layer) !== "column", field: stacking() },
  ] },
  { title: "On small screens", fits: (node) => isPage(node) && layoutOf(node.layer) !== "column", fields: [{ field: stacking() }] },
];

function stacking() {
  return select({
    label: "Put below each other",
    className: "wide",
    read: ({ layer }) => layer.stack ?? (layoutOf(layer) === "free" ? "never" : "phone"),
    values: (value) => ({ stack: value }),
    options: [["phone", "On phones"], ["tablet", "On phones and tablets"], ["never", "Never"]],
  });
}

/// Showing them

const button = (label, onClick, className = "panel-button") => h("button", { type: "button", className, onClick }, label);

const ALIGN = [
  ["x", "start", "Align left", "M4 4v16M8 8h11v3H8zM8 14h6v3H8z"],
  ["x", "center", "Align centers", "M12 4v16M6 8h12v3H6zM9 14h6v3H9z"],
  ["x", "end", "Align right", "M20 4v16M5 8h11v3H5zM10 14h6v3h-6z"],
  ["y", "start", "Align top", "M4 4h16M8 8h3v11H8zM14 8h3v6h-3z"],
  ["y", "center", "Align middles", "M4 12h16M8 6h3v12H8zM14 9h3v6h-3z"],
  ["y", "end", "Align bottom", "M4 20h16M8 5h3v11H8zM14 10h3v6h-3z"],
];

const heading = (nodes) => {
  const [node] = nodes;
  const isOne = nodes.length === 1;
  const items = [
    h("div", { className: "flex items-center justify-between gap-2" },
      h("h2", { className: "truncate font-semibold" }, isOne ? nameOf(node) : `${nodes.length} layers`),
      h("button", { type: "button", className: "small-button", title: "Delete, duplicate and more", onClick: openMenu }, "More")),
  ];
  const aligned = nodes.every((node) => isPlaced(node) && (node.parent || nodes.length > 1));
  if (aligned) {
    const buttons = ALIGN.map(([axis, side, label, path]) =>
      h("button", { type: "button", title: label, aria: { label }, onClick: () => actions.align(axis, side) }, icon(path)),
    );
    items.push(h("div", { className: "align", role: "group", aria: { label: "Line up" } }, ...buttons));
  }
  if (nodes.length > 2 && aligned)
    items.push(h("div", { className: "flex gap-1" }, button("Spread across", () => actions.distribute("x")), button("Spread down", () => actions.distribute("y"))));

  if (isOne && node.of && !node.instance) {
    const isChanged = differences(store.design[node.id] ?? {}).length > 0;
    items.push(
      h("p", { className: "text-slate-600" }, node.layer.isMissing ? "The part that this showed is gone." : "This is a copy of a part. It changes when the part does, except for what you change here."),
      h("div", { className: "flex flex-wrap gap-1" },
        !node.layer.isMissing && button("Go to the part", () => actions.goToPart(node)),
        isChanged && button("Undo what's different", () => actions.reset([node])),
        button("Make it separate", () => actions.detach())),
    );
  } else if (isOne && node.layer.part) {
    const count = instancesOf(store.tree, node.id).length;
    const used = count === 0 ? "Copies of it" : count === 1 ? "The copy of it" : `All ${count} copies`;
    items.push(h("p", { className: "text-slate-600" }, `This is a reusable part. ${used} will change when you change it.`), button("Add a copy", () => actions.usePart(node.id)));
  } else if (isOne && node.instance)
    items.push(h("p", { className: "text-slate-600" }, "This is in a copy of a part. What you change here only changes this copy."));
  return h("div", { className: "grid gap-2 border-b border-slate-200 p-3" }, ...items);
};

const nothingSelected = () =>
  h("div", { className: "grid gap-3 p-3 text-slate-600" },
    h("p", {}, "Click something to change how it looks. Click twice to get to what's in it."),
    h("p", {}, "Insert has sections that are ready to use, such as a header or prices."),
    h("p", {}, "Every page here becomes a page of the website when you publish."),
  );

let shown = null;
let fields = [];

const signature = (nodes) => {
  const visible = SECTIONS.map(({ fits, fields }) =>
    nodes.every(fits) ? fields.map(({ fits = () => true }) => (nodes.every(fits) ? 1 : 0)).join("") : "-",
  );
  const about = nodes.map((node) => [node.id, nameOf(node), node.of, node.layer.part, node.layer.isMissing, Boolean(node.parent)]);
  const counts = nodes.length === 1 && nodes[0].layer.part ? instancesOf(store.tree, nodes[0].id).length : 0;
  const isChanged = nodes.length === 1 && Boolean(nodes[0].of) && differences(store.design[nodes[0].id] ?? {}).length > 0;
  return JSON.stringify([visible, about, counts, isChanged, ui.canEdit]);
};

const build = (nodes) => {
  fields = [];
  if (nodes.length === 0) return [nothingSelected()];
  const sections = SECTIONS.filter(({ fits }) => nodes.every(fits)).map(({ title, fields: all }) => {
    const own = all.filter(({ fits = () => true }) => nodes.every(fits)).map(({ field }) => field(() => store.selected));
    fields.push(...own);
    return own.length > 0 && h("section", { className: "settings-section", aria: { label: title } }, h("h3", {}, title), ...own.map(({ element }) => element));
  });
  return [heading(nodes), ...sections.filter(Boolean)];
};

const render = ({ focus } = {}) => {
  if (!ui.canEdit) return;
  const nodes = store.selected;
  const next = signature(nodes);
  if (wantsAddress && !wantsWebsite(nodes)) wantsAddress = null;
  if (next !== shown) {
    // Keep the place of the keyboard when what's below it changes.
    const label = panel.contains(document.activeElement) && document.activeElement.getAttribute("aria-label");
    shown = next;
    const isBusy = panel.contains(document.activeElement) && store.draft;
    if (isBusy) shown = null;
    else {
      panel.replaceChildren(...build(nodes));
      const labelled = label ? [...panel.querySelectorAll("[aria-label]")] : [];
      labelled.find((element) => element.getAttribute("aria-label") === label)?.focus({ preventScroll: true });
    }
  }
  fields.forEach(({ update }) => update(nodes));
  if (focus) [...panel.querySelectorAll(".field")].find((field) => field.textContent.startsWith(focus))?.querySelector("input")?.focus();
};

const showUsedColors = () => {
  const colors = new Map();
  Object.values(store.design).forEach((layer) =>
    ["fill", "gradient", "color", "border"].forEach((key) => layer[key]?.startsWith("#") && colors.set(layer[key].slice(0, 7), (colors.get(layer[key].slice(0, 7)) ?? 0) + 1)),
  );
  const most = [...colors].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([value]) => value);
  usedColors.replaceChildren(...most.map((value) => h("option", { value })));
};
panel.addEventListener("focusin", ({ target }) => target.type === "color" && showUsedColors());

let frame = null;
const renderSoon = () => {
  frame ??= requestAnimationFrame(() => {
    frame = null;
    render();
  });
};
store.watch(renderSoon);
watchUi(renderSoon);
