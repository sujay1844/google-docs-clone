// Places between other places, so that moving a layer never changes its neighbors. They're
// digits after "0.", compared as text. None ends in the lowest digit, or nothing would fit
// before it.
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

// A digit between two others. At either end it's right next to the last one, which leaves
// room for as many more as possible.
const digitBetween = (low, high, end) => (end === "last" ? low + 1 : end === "first" ? high - 1 : (low + high) >> 1);

const between = (before, after, end) => {
  let place = "";
  for (let i = 0; ; i++) {
    const low = i < before.length ? DIGITS.indexOf(before[i]) : 0;
    const high = after !== null && i < after.length ? DIGITS.indexOf(after[i]) : BASE;
    if (high - low > 1) return place + DIGITS[digitBetween(low, high, end)];
    place += DIGITS[low];
    if (high > low) after = null; // Everything that starts like this comes before it
  }
};

// The last digit is random, so that two people who put something in the same place at once
// don't get the same one.
const placeAt = (before, after, end, random) =>
  between(before ?? "", after ?? null, end) + DIGITS[1 + Math.floor(random() * (BASE - 1))];

export const placeBetween = (before, after, random = Math.random) => {
  const end = before && !after ? "last" : after && !before ? "first" : null;
  return placeAt(before, after, end, random);
};

// For several, the one in the middle comes first, so that none gets long.
export const placesBetween = (before, after, count) => {
  if (count === 0) return [];
  if (count === 1) return [placeBetween(before, after)];
  const half = count >> 1;
  const place = placeAt(before, after, null, Math.random);
  return [...placesBetween(before, place, half), place, ...placesBetween(place, after, count - half - 1)];
};
