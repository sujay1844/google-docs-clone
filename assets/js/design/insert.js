import { actions } from "./actions.js";
import { rectOf, rectOfAll, store, ui, watchUi } from "./canvas.js";
import { h } from "./dom.js";
import { insert, insertAt, nameOf, setValues } from "./edits.js";
import { apply, compose } from "./change.js";
import { LayerView } from "./layer_view.js";
import { buildTree } from "./tree.js";
import library from "../../../lib/google_docs_clone/design/sections.json" with { type: "json" };

// The menu with things that are ready to use: sections, buttons and this design's parts.

const button = document.getElementById("open-insert");
const panel = document.getElementById("insert");
const PICTURE_WIDTH = 168;
const PICTURE_HEIGHT = 96;
const SECTION_WIDTH = 1280;

const pictureOf = (roots, width) => {
  const world = h("div", { className: "picture-world" });
  const picture = h("div", { className: "picture", aria: { hidden: "true" } }, world);
  world.style.width = `${width}px`;
  new LayerView(world).render(roots);
  // How large it is can only be measured on the page.
  requestAnimationFrame(() => {
    const { offsetWidth, offsetHeight } = world.firstElementChild ?? world;
    const scale = Math.min(PICTURE_WIDTH / Math.max(offsetWidth, 1), PICTURE_HEIGHT / Math.max(offsetHeight, 1), 1);
    world.style.transform = `scale(${scale})`;
    world.style.left = `${(PICTURE_WIDTH - offsetWidth * scale) / 2}px`;
    world.style.top = `${(PICTURE_HEIGHT - offsetHeight * scale) / 2}px`;
  });
  return picture;
};

const treeOf = (layer, width) => {
  const frame = { type: "frame", layout: "column", w: width, sh: "hug" };
  const { change } = insert({}, [{ ...frame, children: [layer] }], undefined, ["V"]);
  return buildTree(apply({}, change)).roots;
};

const card = (title, picture, onClick) =>
  h("button", { type: "button", className: "insert-card", onClick: () => {
    close();
    onClick();
  } }, picture, h("span", {}, title));

const sizeOf = (layer, width) => {
  const world = h("div", { className: "invisible fixed" });
  document.body.append(world);
  new LayerView(world).render(treeOf(layer, width));
  const { offsetWidth, offsetHeight } = world.firstElementChild.firstElementChild;
  world.remove();
  return { w: offsetWidth, h: offsetHeight };
};

const addSection = ({ id, layer }) => {
  // Sections fill the width of a page that puts them below each other. On an empty page,
  // that's what the first section makes of it.
  const page = pageForSection();
  if (page && page.children.length === 0 && !page.layer.layout) {
    const { change, ids } = insert(store.design, [layer], page.id, ["V"]);
    store.commit({ ...change, [page.id]: { set: { layout: "column", sh: "hug", stack: null } } }, { select: ids });
    return actions.reveal();
  }
  if (page?.layer.layout === "column") return addToPage(layer, page);
  const width = page?.layer.w ?? SECTION_WIDTH;
  const copy = { ...layer, sw: undefined, w: width };
  const { h } = sizeOf(layer, width);
  if (page) placeOnPage(copy, h, page, id === "header");
  else actions.addCopies([copy], { w: width, h });
};
// Without a layout, a header goes above everything on the page and other sections below it.
// The page gets higher when there's no room.
const placeOnPage = (copy, height, page, isHeader) => {
  const { children, layer } = page;
  const { top } = rectOf(page.id);
  const taken = rectOfAll(children) ?? { top, bottom: top };
  const bottom = Math.max(Math.ceil(taken.bottom - top), 0);
  const shift = isHeader ? Math.max(Math.ceil(height - (taken.top - top)), 0) : 0;
  const { change, ids } = insertAt(store.design, [{ ...copy, x: 0, y: isHeader ? 0 : bottom }], page, children.length);
  const shifted = shift === 0 ? [] : children.filter(({ layer }) => !layer.py).map((node) => setValues(node, { y: (node.layer.y ?? 0) + shift }));
  const needed = isHeader ? bottom + shift : bottom + height;
  store.commit([change, ...shifted, setValues(page, { h: Math.max(layer.h ?? 0, needed) })].reduce(compose), { select: ids });
  actions.reveal();
};
const pageForSection = () => {
  let [node] = store.selected;
  while (node?.parent) node = node.parent;
  return [node, ...store.tree.roots].find((root) => root?.layer.type === "frame" && !root.layer.part && !root.of && !root.layer.locked) ?? null;
};
const addToPage = (layer, page) => {
  // After the section that something is selected in
  const { selected } = store;
  const section = page.children.findLast((child) => selected.some((node) => node.id === child.id || node.id.startsWith(`${child.id}/`) || isIn(node, child)));
  store.selection = section ? [section.id] : [];
  actions.addCopies([layer], { w: 0, h: 0 }, page);
};
const isIn = (node, other) => {
  for (let parent = node.parent; parent; parent = parent.parent) if (parent === other) return true;
  return false;
};

const render = () => {
  const parts = store.tree.roots.flatMap(function find(node) {
    return [...(node.layer.part ? [node] : []), ...(node.of ? [] : node.children.flatMap(find))];
  });
  const group = (title, cards) => h("section", {}, h("h3", {}, title), h("div", { className: "insert-cards" }, ...cards));
  panel.replaceChildren(
    ...(parts.length > 0
      ? [group("Your parts", parts.map((node) => card(nameOf(node), pictureOf([{ ...node, parent: null }], node.layer.w ?? 100), () => actions.usePart(node.id))))]
      : []),
    group("Pieces", library.elements.map(({ title, layer }) => card(title, pictureOf(treeOf(layer, 360)[0].children.map((node) => ({ ...node, parent: null })), 360), () => actions.addCopies([layer], sizeOf(layer, 360))))),
    group("Sections", library.sections.map((section) => card(section.title, pictureOf(treeOf(section.layer, SECTION_WIDTH), SECTION_WIDTH), () => addSection(section)))),
    ...(parts.length === 0 ? [h("p", { className: "pt-3 text-sm text-slate-600" }, "To use something of your own again and again, right-click it and choose Make reusable. It shows up here.")] : []),
  );
};

const close = () => {
  panel.hidden = true;
  panel.replaceChildren();
  button.setAttribute("aria-expanded", "false");
};
const open = () => {
  panel.hidden = false;
  render();
  button.setAttribute("aria-expanded", "true");
  panel.querySelector("button")?.focus({ preventScroll: true });
};

button.addEventListener("click", () => (panel.hidden ? open() : close()));
panel.addEventListener("keydown", (event) => {
  event.stopPropagation();
  if (event.key !== "Escape") return;
  close();
  button.focus();
});
addEventListener("pointerdown", ({ target }) => !panel.hidden && !panel.contains(target) && !button.contains(target) && close(), true);
watchUi(() => !ui.canEdit && close());
