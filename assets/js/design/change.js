import Delta from "quill-delta";

// A design is a map of layers by id. A change is a map by id too, of what happens to each
// layer. That's one of:
//   { new: layer }     add it, or replace it as a whole
//   { del: true }      remove it
//   { set, text }      `set` has new values, where null removes one. `text` has the ops of
//                      a delta for the layer's text, so that people can type together.
// design.ex has the same rules. Both have to give exactly the same results.

const isEmpty = (object) => !object || Object.keys(object).length === 0;

const typed = (text, ops) =>
  new Delta(text ? [{ insert: text }] : []).compose(new Delta(ops)).ops.map(({ insert }) => insert ?? "").join("");

const withValues = (layer, set = {}) =>
  Object.fromEntries(Object.entries({ ...layer, ...set }).filter(([, value]) => value !== null));

const applyEntry = (layer, entry) => {
  if (entry.del) return undefined;
  if (entry.new) return entry.new;
  if (!layer) return undefined;
  const changed = withValues(layer, entry.set);
  return entry.text ? { ...changed, text: typed(changed.text, entry.text) } : changed;
};

// Leaves out what's empty. An entry without anything is null.
const entryOf = (set, ops) => {
  const entry = { ...(!isEmpty(set) && { set }), ...(ops?.length && { text: ops }) };
  return isEmpty(entry) ? null : entry;
};

const mapEntries = (ids, entryFor) => {
  const result = {};
  for (const id of ids) {
    const entry = entryFor(id);
    if (entry) result[id] = entry;
  }
  return result;
};

export const isNothing = isEmpty;

export const apply = (design, change) => {
  const result = { ...design };
  for (const [id, entry] of Object.entries(change)) {
    const layer = applyEntry(result[id], entry);
    if (layer) result[id] = layer;
    else delete result[id];
  }
  return result;
};

const composeEntries = (first, second) => {
  if (!first || !second) return first ?? second;
  if (second.new || second.del) return second;
  if (first.del) return first;
  if (first.new) return { new: applyEntry(first.new, second) };
  return entryOf(
    { ...first.set, ...second.set },
    new Delta(first.text ?? []).compose(new Delta(second.text ?? [])).ops,
  );
};

// One change with the result of `first` followed by `second`.
export const compose = (first, second) =>
  mapEntries(new Set([...Object.keys(first), ...Object.keys(second)]), (id) =>
    composeEntries(first[id], second[id]),
  );

const without = (set = {}, other = {}) =>
  Object.fromEntries(Object.entries(set).filter(([key]) => !(key in other)));

// `cameFirst` is about `done`. Where both set the same value, the one that came last wins.
const transformEntry = (done, entry, cameFirst) => {
  if (!done) return entry;
  if (done.del) return entry.new && cameFirst ? entry : null;
  if (done.new) {
    if (!cameFirst) return null;
    return entry.new || entry.del ? entry : entryOf(entry.set);
  }
  if (entry.del) return entry;
  if (entry.new) return cameFirst ? entry : { new: withValues(entry.new, done.set) };
  return entryOf(
    cameFirst ? entry.set : without(entry.set, done.set),
    entry.text && new Delta(done.text ?? []).transform(new Delta(entry.text), cameFirst).ops,
  );
};

// `change` as it is after `done`, when both were made to the same design.
export const transform = (done, change, cameFirst) =>
  mapEntries(Object.keys(change), (id) => transformEntry(done[id], change[id], cameFirst));

const invertEntry = (layer, entry) => {
  if (!layer) return entry.new ? { del: true } : null;
  if (entry.new || entry.del) return { new: layer };
  const set = Object.fromEntries(Object.keys(entry.set ?? {}).map((key) => [key, layer[key] ?? null]));
  return entryOf(set, entry.text && new Delta(entry.text).invert(new Delta().insert(layer.text ?? "")).ops);
};

// What undoes a change that was made to `design`.
export const invert = (change, design) =>
  mapEntries(Object.keys(change), (id) => invertEntry(design[id], change[id]));

// How sync.js works with changes.
export const designType = { read: (change) => change, write: (change) => change, compose, transform };

// The smallest edit that makes one text another. Never splits an emoji, which is two
// characters to JavaScript.
export const textChange = (before, after) => {
  const isHalf = (text, index) => /^[\ud800-\udbff][\udc00-\udfff]/.test(text.slice(index - 1, index + 1));
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  while (isHalf(before, start) || isHalf(after, start)) start--;
  let end = 0;
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  while (isHalf(before, before.length - end) || isHalf(after, after.length - end)) end--;
  return new Delta()
    .retain(start)
    .insert(after.slice(start, after.length - end))
    .delete(before.length - start - end).ops;
};
