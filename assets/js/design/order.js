// Places between other places, so that moving a layer never changes its neighbors. They're
// digits after "0.", compared as text. None ends in the lowest digit, or nothing would fit
// before it.
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

const middle = (before, after) => {
  let place = "";
  for (let i = 0; ; i++) {
    const low = i < before.length ? DIGITS.indexOf(before[i]) : 0;
    const high = after !== null && i < after.length ? DIGITS.indexOf(after[i]) : BASE;
    if (high - low > 1) return place + DIGITS[(low + high) >> 1];
    place += DIGITS[low];
    if (high > low) after = null; // Everything that starts like this comes before it
  }
};

// The end gets a random digit, so that two people who put something in the same place
// at once don't get the same one.
export const placeBetween = (before, after, random = Math.random) =>
  middle(before ?? "", after ?? null) + DIGITS[1 + Math.floor(random() * (BASE - 1))];

export const placesBetween = (before, after, count) => {
  const places = [];
  for (let i = 0; i < count; i++) places.push(placeBetween(places.at(-1) ?? before, after));
  return places;
};
