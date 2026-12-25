import { classesOf, layoutOf, readingOrder, styleOf } from "./style.js";

const looks = new WeakMap(); // Layer -> how it looks. Layers never change, a change makes new ones

const lookOf = (layer, place, order) => {
  const known = looks.get(layer);
  if (known?.place === place && known.order === order) return known;
  const look = { place, order, style: styleOf(layer, place, order), classes: classesOf(layer, place) };
  looks.set(layer, look);
  return look;
};

const setText = (element, text) => {
  if (element.textContent !== text) element.textContent = text;
};

// Shows layers on the page, and changes only what's different from before.
export class LayerView {
  // `rootStyle` is extra style for layers that aren't in another one.
  constructor(container, { rootStyle = () => "" } = {}) {
    this.container = container;
    this.rootStyle = rootStyle;
    this.shown = new Map(); // Node id -> { element, node, style, classes }
    this.editing = null; // The element of a text that's being typed in, see text_editing.js
  }

  render(roots) {
    const seen = new Set();
    this.place(this.container, roots, null, seen);
    for (const [id, { element }] of this.shown) {
      if (seen.has(id)) continue;
      element.remove();
      this.shown.delete(id);
    }
  }

  place(container, nodes, frame, seen) {
    const visible = nodes.filter(({ layer }) => !layer.hidden);
    const orders = frame ? readingOrder(frame.layer, nodes) : [];
    const place = frame ? layoutOf(frame.layer) : null;
    visible.forEach((node, i) => {
      const element = this.show(node, place, frame ? orders[nodes.indexOf(node)] : 0);
      seen.add(node.id);
      this.putAt(container, i, element);
      if (node.layer.type === "frame") this.place(element, node.children, node, seen);
    });
  }

  putAt(container, index, element) {
    if (container.children[index] === element) return;
    // Moving an element that's typed in would end that, so what's before it goes instead. If
    // that's still needed, its turn comes later.
    if (this.editing && element.parentElement === container && element.contains(this.editing))
      while (container.children[index] !== element) container.children[index].remove();
    else container.insertBefore(element, container.children[index] ?? null);
  }

  show(node, place, order) {
    const { id, layer } = node;
    const isImage = layer.type === "image";
    let shown = this.shown.get(id);
    if (shown && (shown.element.tagName === "IMG") !== isImage) {
      shown.element.remove();
      shown = null;
    }
    if (!shown) {
      const element = document.createElement(isImage ? "img" : "div");
      element.dataset.id = id;
      element.draggable = false;
      shown = { element };
      this.shown.set(id, shown);
    }
    const { element } = shown;
    const look = lookOf(layer, place, order);
    const style = node.parent ? look.style : `${look.style};${this.rootStyle(layer)}`;
    if (shown.style !== style) element.style.cssText = shown.style = style;
    const classes = `${look.classes}${layer.isMissing ? " missing" : ""}${layer.link ? " linked" : ""}`;
    if (shown.classes !== classes) element.className = shown.classes = classes;
    if (layer.type === "text" && element !== this.editing) setText(element, layer.text ?? "");
    if (isImage && shown.image !== layer.image) {
      if (layer.image) element.src = layer.image;
      else element.removeAttribute("src");
      shown.image = layer.image;
    }
    if (isImage) element.alt = layer.alt ?? "";
    shown.node = node;
    return element;
  }

  elementOf(id) {
    return this.shown.get(id)?.element;
  }

  // The node that an element on the page belongs to
  nodeAt(target) {
    const element = target?.closest?.("[data-id]");
    const shown = element && this.shown.get(element.dataset.id);
    return shown?.element === element ? shown.node : null;
  }
}
