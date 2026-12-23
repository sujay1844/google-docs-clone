const ADJECTIVES = [
  "Amber", "Brave", "Calm", "Clever", "Cosmic", "Eager", "Gentle", "Golden",
  "Happy", "Jolly", "Lucky", "Mellow", "Nimble", "Quiet", "Swift", "Teal",
];
const ANIMALS = [
  "Badger", "Dolphin", "Falcon", "Fox", "Gecko", "Heron", "Koala", "Lynx",
  "Magpie", "Otter", "Panda", "Puffin", "Rabbit", "Seal", "Tiger", "Wombat",
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Identifies this page, so one person can have the document open twice.
const clientId = Math.random().toString(36).slice(2);

const name = localStorage.getItem("name") || `${pick(ADJECTIVES)} ${pick(ANIMALS)}`;
localStorage.setItem("name", name);

export { clientId, name };
