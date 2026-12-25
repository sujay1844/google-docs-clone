import { store } from "./canvas.js";
import { canHave, setAll } from "./edits.js";
import { h } from "./dom.js";

// The controls in the settings, for one or more layers. Each is `{ element, update }`.
// While someone drags a slider or picks a color, others see it, but it's only saved in
// the end. `values` is what a new value means for a layer.

const same = (nodes, read) => {
  const [first, ...others] = nodes.map(read);
  return others.every((value) => value === first) ? { value: first } : { isMixed: true };
};

const row = (label, control, className = "") => h("label", { className: `field ${className}` }, h("span", {}, label), control);

// The layers when someone started with a control, because a click elsewhere selects others
// before the control hears that it's done.
const follow = (control, nodesOf, valuesOf) => {
  let nodes = null;
  const start = () => (nodes = nodesOf());
  const change = () => {
    const values = valuesOf();
    const current = (nodes ?? nodesOf()).map(({ id }) => store.node(id)).filter(Boolean);
    return values && current.length > 0 ? setAll(current, values) : null;
  };
  control.addEventListener("focus", start);
  control.addEventListener("pointerdown", start);
  control.addEventListener("input", () => store.setDraft(change()));
  control.addEventListener("change", () => {
    const result = change();
    if (result) store.commit(result);
    else store.setDraft(null);
  });
  control.addEventListener("blur", () => {
    nodes = null;
    store.setDraft(null);
  });
  control.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && control.tagName !== "TEXTAREA") control.blur();
    if (event.key !== "Escape") return;
    event.stopPropagation();
    store.setDraft(null);
    control.dispatchEvent(new Event("reset"));
    control.blur();
  });
};

const set = (control, value) => {
  if (control !== document.activeElement && control.value !== value) control.value = value;
};

export const number = ({ label, title, read, values, min, max, step = 1, className }) => (nodesOf) => {
  const input = h("input", { type: "number", min, max, step, title, aria: { label: title ?? label } });
  const show = ({ value, isMixed }) => {
    input.placeholder = isMixed ? "Mixed" : "";
    return isMixed || value === undefined || value === null ? "" : String(Math.round(value * 100) / 100);
  };
  const reset = () => (input.value = show(same(nodesOf(), read)));
  input.addEventListener("reset", reset);
  follow(input, nodesOf, () => {
    if (input.value === "" || !Number.isFinite(input.valueAsNumber)) return null;
    const value = Math.min(Math.max(input.valueAsNumber, min ?? -100_000), max ?? 100_000);
    return (node) => values(value, node);
  });
  // After typing something that isn't possible, it shows what it became.
  input.addEventListener("blur", reset);
  return { element: row(label, input, className), update: (nodes) => set(input, show(same(nodes, read))) };
};

export const select = ({ label, title, read, options, onPick, values, className }) => (nodesOf) => {
  const input = h("select", { title, aria: { label: title ?? label } });
  let shown = null;
  input.addEventListener("change", () => {
    const nodes = nodesOf();
    if (onPick) onPick(nodes, input.value);
    else store.commit(setAll(nodes, (node) => values(input.value, node)));
  });
  const update = (nodes) => {
    const list = typeof options === "function" ? options(nodes) : options;
    const state = JSON.stringify(list);
    if (state !== shown) input.replaceChildren(...list.map(([value, text]) => h("option", { value }, text)), h("option", { value: "mixed", hidden: true }, "Mixed"));
    shown = state;
    const { value, isMixed } = same(nodes, read);
    input.value = isMixed ? "mixed" : value;
  };
  return { element: row(label, input, className), update };
};

// A few options next to each other, of which one is chosen
export const choice = ({ label, read, options, onPick, values }) => (nodesOf) => {
  const buttons = options.map(([value, text, path]) =>
    h("button", {
      type: "button", title: text, aria: { label: text, pressed: "false" }, data: { value },
      onClick: () => (onPick ? onPick(nodesOf(), value) : store.commit(setAll(nodesOf(), (node) => values(value, node)))),
    }, path ?? text),
  );
  const group = h("div", { className: "choice", role: "group", aria: { label } }, ...buttons);
  const update = (nodes) => {
    const { value } = same(nodes, read);
    buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.value === value)));
  };
  return { element: h("div", { className: "field wide" }, h("span", {}, label), group), update };
};

export const toggle = ({ label, read, values, title }) => (nodesOf) => {
  const input = h("input", { type: "checkbox" });
  input.addEventListener("change", () => store.commit(setAll(nodesOf(), (node) => values(input.checked, node))));
  const update = (nodes) => {
    const { value, isMixed } = same(nodes, read);
    input.checked = Boolean(value);
    input.indeterminate = Boolean(isMixed);
  };
  return { element: h("label", { className: "toggle", title }, input, label), update };
};

export const slider = ({ label, read, values, min, max, step, format }) => (nodesOf) => {
  const input = h("input", { type: "range", min, max, step, aria: { label } });
  const output = h("output", {});
  follow(input, nodesOf, () => (node) => values(input.valueAsNumber, node));
  const update = (nodes) => {
    const { value, isMixed } = same(nodes, read);
    if (input !== document.activeElement && !isMixed) input.value = value;
    output.textContent = isMixed ? "Mixed" : format(value);
  };
  return { element: h("label", { className: "field wide" }, h("span", {}, label), h("span", { className: "slider" }, input, output)), update };
};

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
// The code of a color that has a name, such as "orange"
const codeOf = (name) => {
  if (!CSS.supports("color", name)) return "";
  const context = document.createElement("canvas").getContext("2d");
  context.fillStyle = name;
  return context.fillStyle;
};
export const parseColor = (text) => {
  const digits = (text.trim().match(HEX) ?? codeOf(text.trim()).match(HEX))?.[1].toLowerCase();
  if (!digits) return null;
  return `#${digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits}`;
};

// With `first`, the color to start with, it can also be empty.
export const color = ({ label, key, fallback, first, only = () => true }) => (nodesOf) => {
  const read = ({ layer }) => layer[key] ?? fallback ?? null;
  const usable = () => nodesOf().filter((node) => canHave(node, key) && only(node));
  const picker = h("input", { type: "color", aria: { label } });
  picker.setAttribute("list", "used-colors");
  const text = h("input", { type: "text", maxLength: 30, spellcheck: false, aria: { label: `${label}, as a code` } });
  // The picker doesn't know how see-through a color is, so that stays.
  const alphaOf = (value) => (value?.length === 9 ? value.slice(7) : "");
  follow(picker, usable, () => (node) => ({ [key]: picker.value + alphaOf(read(node)) }));
  follow(text, usable, () => {
    const value = parseColor(text.value);
    return value && { [key]: value };
  });
  const clear = first !== undefined && h("button", { type: "button", className: "small-button", onClick: () => store.commit(setAll(usable(), { [key]: null })) }, "Remove");
  if (clear) clear.setAttribute("aria-label", `Remove ${label.toLowerCase()}`);
  const add = first !== undefined && h("button", { type: "button", className: "small-button", onClick: () => store.commit(setAll(usable(), { [key]: first })) }, "Add");
  if (add) add.setAttribute("aria-label", `Add ${label.toLowerCase()}`);
  const controls = h("span", { className: "color" }, picker, text, clear);
  const reset = () => {
    const { value, isMixed } = same(usable(), read);
    text.value = isMixed ? "" : (value ?? "");
  };
  text.addEventListener("reset", reset);
  text.addEventListener("blur", reset);
  const update = (nodes) => {
    const { value, isMixed } = same(nodes.filter((node) => canHave(node, key) && only(node)), read);
    controls.hidden = !value && !isMixed;
    if (add) add.hidden = !controls.hidden;
    if (picker !== document.activeElement) picker.value = (value ?? "#000000").slice(0, 7);
    text.placeholder = isMixed ? "Mixed" : "";
    set(text, value ?? "");
  };
  return { element: h("div", { className: "field wide" }, h("span", {}, label), controls, add), update };
};

export const text = ({ label, read, values, placeholder, type = "text", title }) => (nodesOf) => {
  const input = h("input", { type, placeholder, title, maxLength: 1000 });
  input.addEventListener("reset", () => (input.value = same(nodesOf(), read).value ?? ""));
  let nodes = null;
  input.addEventListener("focus", () => (nodes = nodesOf()));
  input.addEventListener("change", () => {
    const current = (nodes ?? nodesOf()).map(({ id }) => store.node(id)).filter(Boolean);
    const change = values(input.value.trim(), current);
    if (change) store.commit(setAll(current, change));
    input.setAttribute("aria-invalid", String(!change));
  });
  input.addEventListener("keydown", (event) => event.key === "Enter" && input.blur());
  const update = (nodes) => {
    set(input, same(nodes, read).value ?? "");
    if (input !== document.activeElement) input.removeAttribute("aria-invalid");
  };
  return { element: row(label, input, "wide"), update };
};
