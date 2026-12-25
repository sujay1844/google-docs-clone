import { store } from "./canvas.js";
import { LayerView } from "./layer_view.js";
import { isFlow, layoutOf } from "./style.js";
import { ancestors, isPage } from "./tree.js";

// Shows a page the way it is on a website, on screens of different sizes. It follows
// what others change in the meantime. html.ex makes the same for published pages.

const PHONE = 640;
const TABLET = 1024;

const dialog = document.getElementById("preview");
const container = document.getElementById("preview-page");
const view = new LayerView(container);
const sizes = [...dialog.querySelectorAll("[data-width]")];
let pageId = null;

export const frameOfPage = ({ w = 100, h = 100, ...layer }) => ({
  className: [
    "page", isFlow(layoutOf(layer)) ? "flow-page" : "free-page",
    ...(w > PHONE ? ["adapts-phone"] : []),
    ...(w > TABLET ? ["adapts-tablet"] : []),
  ].join(" "),
  style: `--page-width:${w}px;--page-height:${h}px`,
});

const render = () => {
  if (!dialog.open) return;
  const pages = store.tree.roots.filter((node) => isPage(node) && !node.layer.hidden);
  const page = pages.find(({ id }) => id === pageId) ?? pages[0];
  view.render(page ? [page] : []);
  if (!page) return;
  const { className, style } = frameOfPage(page.layer);
  container.className = className;
  container.style.cssText = style;
  container.parentElement.style.background = page.layer.fill ?? "";
};
store.watch(render);

const open = () => {
  const [node] = store.selected;
  const root = node && [node, ...ancestors(node)].at(-1);
  pageId = root && isPage(root) ? root.id : null;
  dialog.showModal();
  render();
};
document.getElementById("open-preview").addEventListener("click", open);

sizes.forEach((button) =>
  button.addEventListener("click", () => {
    sizes.forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
    const { width } = button.dataset;
    container.parentElement.style.maxWidth = width && `${width}px`;
  }),
);

container.addEventListener("click", ({ target }) => {
  let node = view.nodeAt(target);
  while (node && !node.layer.link) node = node.parent;
  const link = node?.layer.link;
  if (!link) return;
  if (!link.startsWith("page:")) return void window.open(link, "_blank", "noopener");
  pageId = link.slice("page:".length);
  render();
  container.parentElement.scrollTo(0, 0);
});
