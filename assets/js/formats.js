import Delta from "quill-delta";

// What documents can have. The server refuses anything else, see formats.ex.
const isHexColor = (value) => /^#[0-9a-f]{6}$/.test(value);
const isTrue = (value) => value === true;
const oneOf = (...values) => (value) => values.includes(value);
const LINK = /^(https?:\/\/|mailto:)\S+$/i;

const RULES = {
  bold: isTrue,
  italic: isTrue,
  underline: isTrue,
  strike: isTrue,
  code: isTrue,
  link: (value) => LINK.test(value) && value.isWellFormed() && value.length <= 2000,
  color: isHexColor,
  background: isHexColor,
  header: oneOf(1, 2, 3, 4, 5, 6),
  list: oneOf("ordered", "bullet", "checked", "unchecked"),
  indent: oneOf(1, 2, 3, 4, 5, 6, 7, 8),
  align: oneOf("center", "right", "justify"),
  blockquote: isTrue,
  "code-block": oneOf("plain"),
  table: (value) => /^row-[a-z0-9]{1,8}$/.test(value),
  alt: (value) => typeof value === "string" && value.isWellFormed() && value.length > 0 && value.length <= 200,
  width: (value) => /^[1-9][0-9]{0,3}$/.test(value),
};
const EMBEDS = {
  divider: isTrue,
  image: (value) => /^(https?:\/\/|\/images\/)\S+$/i.test(value) && value.length <= 2000,
};

export const FORMATS = [...Object.keys(RULES).filter((name) => !["alt", "width"].includes(name)), ...Object.keys(EMBEDS)];

// Text copied from elsewhere can have any formatting. Keep what documents support.
export const clean = (delta) =>
  delta.reduce((result, { insert, attributes = {} }) => {
    if (typeof insert === "object") {
      const [[name, value]] = Object.entries(insert);
      if (!EMBEDS[name]?.(value)) return result;
    }
    const kept = Object.entries(attributes).filter(([name, value]) => RULES[name]?.(value));
    return result.insert(insert, Object.fromEntries(kept));
  }, new Delta());

// Makes a link out of whatever someone typed as an address.
export const toLink = (address) => {
  const url = address.trim().replace(/\s/g, "%20").slice(0, 1900).toWellFormed();
  if (LINK.test(url)) return url;
  return /^[^\s@/:]+@[^\s@/:]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
};
