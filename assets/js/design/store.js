import { apply, compose, invert, isNothing, transform } from "./change.js";
import { buildTree } from "./tree.js";

const MAX_UNDO = 300;
const GROUP_MS = 1000;

// Leaves out what a change doesn't change.
const withoutNoise = (change, design) =>
  Object.fromEntries(
    Object.entries(change).flatMap(([id, entry]) => {
      const layer = design[id];
      if (entry.new) return [[id, entry]];
      if (!layer) return [];
      if (entry.del) return [[id, entry]];
      const set = Object.fromEntries(
        Object.entries(entry.set ?? {}).filter(([key, value]) => (layer[key] ?? null) !== value),
      );
      const kept = { ...(!isNothing(set) && { set }), ...(entry.text?.length && { text: entry.text }) };
      return isNothing(kept) ? [] : [[id, kept]];
    }),
  );

// The design on this page, and what's selected in it. While someone drags something or
// moves a slider, that's a draft. It's shown on top of the design, also to others, and
// becomes a change when they let go.
export class Store {
  // `onCommit` gets every change that this person made.
  constructor({ onCommit = () => {}, now = Date.now } = {}) {
    Object.assign(this, { onCommit, now });
    this.design = {};
    this.draft = null;
    this.othersDrafts = new Map(); // Client id -> change
    this.selection = []; // Ids of nodes, see tree.js
    this.undos = []; // { change, group, at }
    this.redos = [];
    this.listeners = new Set();
    this.isLocked = false; // While this person can't change anything
  }

  // Calls `listener` after every change of what's shown or selected.
  watch(listener) {
    this.listeners.add(listener);
  }

  changed() {
    this.cached = null;
    const { nodes } = this.tree;
    this.selection = this.selection.filter((id) => nodes.has(id));
    this.listeners.forEach((listener) => listener());
  }

  // The design with everyone's drafts, as a tree.
  get tree() {
    if (!this.cached) {
      const drafts = [...this.othersDrafts.values(), this.draft].filter(Boolean);
      this.shown = drafts.reduce(apply, this.design);
      this.cached = buildTree(this.shown);
    }
    return this.cached;
  }

  node(id) {
    return this.tree.nodes.get(id);
  }

  get selected() {
    return this.selection.map((id) => this.node(id)).filter(Boolean);
  }

  load(design) {
    this.design = design;
    this.changed();
  }

  select(ids) {
    this.selection = [...new Set(ids)];
    this.changed();
  }

  setDraft(change) {
    if (!change && !this.draft) return;
    this.draft = change;
    this.changed();
  }

  setOthersDraft(id, change) {
    if (!change && !this.othersDrafts.has(id)) return;
    if (change) this.othersDrafts.set(id, change);
    else this.othersDrafts.delete(id);
    this.changed();
  }

  // Makes a change that can be undone. Changes with the same `group` are undone together
  // when there's little time between them, or always with `joins`.
  commit(change, { group = null, joins = false, select } = {}) {
    const real = this.isLocked ? {} : withoutNoise(change, this.design);
    this.draft = null;
    if (select) this.selection = select;
    if (isNothing(real)) return this.changed();
    const inverse = invert(real, this.design);
    this.design = apply(this.design, real);
    this.redos = [];
    this.remember(inverse, group, joins);
    this.onCommit(real);
    this.changed();
  }

  remember(inverse, group, joins) {
    const last = this.undos.at(-1);
    const at = this.now();
    const isSame = group && last?.group === group && (joins || at - last.at < GROUP_MS);
    if (isSame) this.undos.pop();
    const change = isSame ? withoutNoise(compose(inverse, last.change), this.design) : inverse;
    if (!isNothing(change)) this.undos.push({ change, group, at });
    if (this.undos.length > MAX_UNDO) this.undos.shift();
  }

  // Someone else's change. What this person can undo stays about their own changes.
  receive(change) {
    for (const stack of [this.undos, this.redos]) {
      let remote = change;
      for (let i = stack.length - 1; i >= 0; i--) {
        const own = stack[i].change;
        stack[i] = { ...stack[i], change: transform(remote, own, false) };
        remote = transform(own, remote, true);
      }
    }
    this.design = apply(this.design, change);
    this.changed();
  }

  undo() {
    return this.step(this.undos, this.redos);
  }

  redo() {
    return this.step(this.redos, this.undos);
  }

  step(from, to) {
    if (this.isLocked) return false;
    let change = {};
    // Nothing may be left to undo after what others did.
    while (from.length > 0 && isNothing(change)) change = withoutNoise(from.pop().change, this.design);
    if (isNothing(change)) return false;
    to.push({ change: invert(change, this.design), group: null, at: 0 });
    this.design = apply(this.design, change);
    this.draft = null;
    const ids = Object.keys(change).filter((id) => this.design[id]);
    const highest = ids.filter((id) => !ids.includes(this.design[id].parent));
    if (highest.length > 0) this.selection = highest;
    this.onCommit(change);
    this.changed();
    return true;
  }
}
