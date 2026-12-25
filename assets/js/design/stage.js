import { height, width } from "./geometry.js";

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 16;
const MARGIN = 48;
const TOOLBAR = 32; // More room below
const LINE_PX = 16;

// The part of the page that shows the canvas: where it's scrolled to and how large
// things are. Points and rectangles on the canvas don't change with that.
export class Stage {
  constructor(element, world) {
    Object.assign(this, { element, world, x: 0, y: 0, zoom: 1, listeners: new Set() });
    this.element.addEventListener("wheel", (event) => this.onWheel(event), { passive: false });
    new ResizeObserver(() => this.changed()).observe(element);
  }

  watch(listener) {
    this.listeners.add(listener);
  }

  changed() {
    this.world.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.zoom})`;
    this.element.style.setProperty("--zoom", this.zoom);
    this.element.style.backgroundPosition = `${this.x}px ${this.y}px`;
    this.listeners.forEach((listener) => listener());
  }

  get box() {
    return this.element.getBoundingClientRect();
  }

  // From a place on the screen, such as in an event, to one on the canvas
  toCanvas({ clientX, clientY }) {
    const { left, top } = this.box;
    return { x: (clientX - left - this.x) / this.zoom, y: (clientY - top - this.y) / this.zoom };
  }

  // From the canvas to a place in this element
  toStage({ x, y }) {
    return { x: x * this.zoom + this.x, y: y * this.zoom + this.y };
  }

  rectToStage(rect) {
    const from = this.toStage({ x: rect.left, y: rect.top });
    return { left: from.x, top: from.y, width: width(rect) * this.zoom, height: height(rect) * this.zoom };
  }

  // Where an element in the world is on the canvas
  rectOf(element) {
    if (!element) return null;
    const { left, top, right, bottom } = element.getBoundingClientRect();
    const from = this.toCanvas({ clientX: left, clientY: top });
    const to = this.toCanvas({ clientX: right, clientY: bottom });
    return { left: from.x, top: from.y, right: to.x, bottom: to.y };
  }

  get visible() {
    const { left, top, right, bottom } = this.box;
    const from = this.toCanvas({ clientX: left, clientY: top });
    const to = this.toCanvas({ clientX: right, clientY: bottom });
    return { left: from.x, top: from.y, right: to.x, bottom: to.y };
  }

  pan(x, y) {
    this.x += x;
    this.y += y;
    this.changed();
  }

  // Zooms while keeping what's at `at` on the screen in its place, by default the middle.
  zoomTo(zoom, at) {
    const { left, top, width, height } = this.box;
    const [x, y] = at ? [at.clientX - left, at.clientY - top] : [width / 2, height / 2];
    const next = Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);
    this.x = x - ((x - this.x) / this.zoom) * next;
    this.y = y - ((y - this.y) / this.zoom) * next;
    this.zoom = next;
    this.changed();
  }

  // Shows all of a rectangle. Zooms in no further than `max`.
  fit(rect, max = 1) {
    const { width: w, height: h } = this.box;
    const zoom = Math.min((w - 2 * MARGIN) / Math.max(width(rect), 1), (h - 2 * MARGIN - TOOLBAR) / Math.max(height(rect), 1), max);
    this.zoom = Math.max(zoom, MIN_ZOOM);
    this.x = w / 2 - ((rect.left + rect.right) / 2) * this.zoom;
    this.y = (h - TOOLBAR) / 2 - ((rect.top + rect.bottom) / 2) * this.zoom;
    this.changed();
  }

  // Scrolls just far enough to show a rectangle, when it isn't on the screen yet.
  reveal(rect) {
    const { visible } = this;
    const isShown = rect.left < visible.right && rect.right > visible.left && rect.top < visible.bottom && rect.bottom > visible.top;
    if (isShown) return;
    if (width(rect) > width(visible) || height(rect) > height(visible)) return this.fit(rect, this.zoom);
    const center = this.toStage({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });
    const { width: w, height: h } = this.box;
    this.pan(w / 2 - center.x, h / 2 - center.y);
  }

  onWheel(event) {
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : 1;
    const [x, y] = [event.deltaX * unit, event.deltaY * unit];
    // Pinching on a touchpad is a wheel event with the Ctrl key too.
    if (event.ctrlKey || event.metaKey) this.zoomTo(this.zoom * Math.exp(-Math.max(-50, Math.min(50, y)) * 0.01), event);
    else if (event.shiftKey && x === 0) this.pan(-y, 0);
    else this.pan(-x, -y);
  }
}

