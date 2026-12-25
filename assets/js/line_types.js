import Delta, { AttributeMap } from "quill-delta";

// A line is one of these at a time, so they are treated as one value. Otherwise, when
// one person makes a line a heading while another makes it a list item, it would become
// both, which the editor can't show. The server does the same, see delta.ex.
const LINE_TYPES = ["header", "list", "blockquote", "code-block", "table"];
const NONE = Object.fromEntries(LINE_TYPES.map((type) => [type, null]));

const { compose, transform, invert } = AttributeMap;

// What the attributes do to the line type: set it, remove it (NONE) or nothing.
const lineType = (attributes = {}) => {
  const type = LINE_TYPES.find((key) => attributes[key] != null);
  if (type) return { [type]: attributes[type] };
  return LINE_TYPES.some((key) => key in attributes) ? NONE : undefined;
};
const others = (attributes = {}) =>
  Object.fromEntries(Object.entries(attributes).filter(([key]) => !LINE_TYPES.includes(key)));
const join = (attributes, type) => {
  const result = { ...attributes, ...type };
  return Object.keys(result).length ? result : undefined;
};

AttributeMap.compose = (a, b, keepNull) => {
  const type = lineType(b) ?? lineType(a);
  return join(compose(others(a), others(b), keepNull), type === NONE && !keepNull ? {} : type);
};

AttributeMap.transform = (a, b, priority) =>
  join(transform(others(a), others(b), priority), priority && lineType(a) ? {} : lineType(b));

AttributeMap.invert = (attributes, base) =>
  join(invert(others(attributes), others(base)), lineType(attributes) && (lineType(base) ?? NONE));

// Spells out what an edit does to line types, as the functions above expect.
export const normalize = (delta) =>
  new Delta(
    delta.ops.map((op) =>
      op.retain && op.attributes
        ? { ...op, attributes: AttributeMap.compose(op.attributes, undefined, true) }
        : op,
    ),
  );
