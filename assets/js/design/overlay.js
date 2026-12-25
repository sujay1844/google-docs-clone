// What's drawn over the canvas, always as large on the screen no matter the zoom: names
// of pages, selections, handles, lines and what others are doing.
export class Overlay {
  constructor(element) {
    this.element = element;
    this.shown = new Map(); // Key -> { element, state }
  }

  // Each item has a `key` and `className`, and can have a place ({ left, top, width,
  // height }), `text`, `color` and `data`.
  draw(items) {
    const seen = new Set();
    items.forEach((item) => {
      seen.add(item.key);
      let shown = this.shown.get(item.key);
      if (!shown) {
        shown = { element: document.createElement("div"), state: "" };
        this.shown.set(item.key, shown);
        this.element.append(shown.element);
      }
      const state = JSON.stringify(item);
      if (shown.state === state) return;
      shown.state = state;
      const { element } = shown;
      const { left, top, width, height, className, text = "", color, data = {} } = item;
      element.className = className;
      if (element.textContent !== text) element.textContent = text;
      element.style.cssText = [
        `translate:${left}px ${top}px`,
        width !== undefined && `width:${width}px`,
        height !== undefined && `height:${height}px`,
        color && `--color:${color}`,
      ].filter(Boolean).join(";");
      Object.assign(element.dataset, data);
    });
    for (const [key, { element }] of this.shown) {
      if (seen.has(key)) continue;
      element.remove();
      this.shown.delete(key);
    }
  }
}
