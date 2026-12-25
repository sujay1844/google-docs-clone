// How random designs look according to the editor, for the server to compare with, since
// published pages have to look the same. To write the file again:
//   node test/fixtures/design_looks.mjs > test/fixtures/design_looks.json
import { classesOf, layoutOf, readingOrder, styleOf } from "../../assets/js/design/style.js";
import { buildTree, OPTIONAL } from "../../assets/js/design/tree.js";
import { randomFrom } from "./design_changes.mjs";

const random = randomFrom(7);
const pick = (list) => list[Math.floor(random() * list.length)];
const number = () => Math.round((random() * 400 - 100) * 1000) / 1000;
const size = () => pick([0, 10, 33.335, 120, 400.5]);
const IDS = ["a", "b", "c", "d", "e", "f", "g", "h"];

const VALUES = {
  name: () => "Name", x: number, y: number, x2: number, y2: number, w: size, h: size,
  px: () => pick(["start", "center", "end", "both"]), py: () => pick(["start", "center", "end", "both"]),
  sw: () => pick(["fixed", "hug", "fill"]), sh: () => pick(["fixed", "hug", "fill"]),
  opacity: () => pick([0.5, 0.333333, 1]), fill: () => "#ff0000", gradient: () => "#0000ff80", angle: () => 90.5,
  border: () => "#000000", borderWidth: () => pick([0, 1, 2.5]), radius: size, shadow: () => pick(["small", "medium", "large"]),
  link: () => "https://example.com", phone: () => "hide", hidden: () => pick([true, false]),
  layout: () => pick(["free", "row", "column", "grid"]), gap: size, padX: size, padY: size,
  align: () => pick(["start", "center", "end"]), justify: () => pick(["start", "center", "end", "between"]),
  wrap: () => pick([true, false]), columns: () => 3, clip: () => pick([true, false]),
  stack: () => pick(["phone", "tablet", "never"]), part: () => true,
  font: () => pick(["inter", "caveat", "mono"]), size: () => pick([12, 28, 29, 64.5]), phoneSize: () => 20, weight: () => 700,
  color: () => "#123456", textAlign: () => pick(["left", "center", "right"]), lineHeight: () => 1.25, spacing: () => pick([0, -0.5]),
  fit: () => pick(["cover", "contain"]),
};

const layer = () => {
  const values = Object.entries(VALUES).filter(() => random() < 0.4).map(([key, value]) => [key, OPTIONAL.includes(key) && random() < 0.1 ? "none" : value()]);
  const type = pick(["frame", "frame", "frame", "text", "rect", "ellipse", "image", "instance", "instance"]);
  return {
    type, order: pick(["A", "B", "C"]), ...Object.fromEntries(values),
    ...(random() < 0.7 && { parent: pick(IDS) }),
    ...(type === "text" && { text: pick(["Hi", "", "a\nb"]) }),
    ...(type === "instance" && {
      of: pick(IDS),
      ...(random() < 0.6 && { [`over:${pick(IDS)}:text`]: "Other" }),
      ...(random() < 0.6 && { [`over:${pick(IDS)}/${pick(IDS)}:fill`]: "#00ff00" }),
      ...(random() < 0.6 && { [`over:${pick(IDS)}:hidden`]: true }),
    }),
  };
};

const describe = (node, place, order) => {
  const { isMissing, ...values } = node.layer;
  const orders = readingOrder(node.layer, node.children);
  return {
    id: node.id, layer: values, style: styleOf(node.layer, place, order), classes: classesOf(node.layer, place),
    children: node.children.map((child, i) => describe(child, layoutOf(node.layer), orders[i])),
  };
};

const examples = Array.from({ length: 150 }, () => {
  const design = Object.fromEntries(IDS.map((id) => [id, layer()]));
  return { design, nodes: buildTree(design).roots.map((node) => describe(node, null, 0)) };
});
console.log(`[\n${examples.map((example) => JSON.stringify(example)).join(",\n")}\n]`);
