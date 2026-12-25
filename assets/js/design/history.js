import { apply, compose } from "./change.js";

const count = (change, kind) => Object.values(change).filter((entry) => entry[kind]).length;

// How versions of a design work, for `Timeline`. The size is the number of layers.
export const designHistory = {
  read: (design) => design,
  readChange: (change) => change,
  apply,
  compose,
  size: (design) => Object.keys(design).length,
  deleted: (change) => count(change, "del"),
  growth: (change) => count(change, "new") - count(change, "del"),
  minLoss: 5,
};
