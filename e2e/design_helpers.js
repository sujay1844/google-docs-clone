const { expect } = require("@playwright/test");
const { saved } = require("./helpers");

const newDesign = async (page, start = "New design") => {
  await page.goto("/");
  await page.getByRole("button", { name: start }).click();
  await saved(page);
  await page.waitForFunction(() => window.design);
  return new URL(page.url()).pathname;
};

const openDesign = async (browser, path, options) => {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto(path);
  await saved(page);
  await page.waitForFunction(() => window.design);
  return page;
};

// All layers, by id
const layers = (page) => page.evaluate(() => window.design.store.design);
const named = async (page, name) => {
  const found = Object.entries(await layers(page)).filter(([, layer]) => layer.name === name || layer.text === name);
  expect(found, `one layer called ${name}`).toHaveLength(1);
  return { id: found[0][0], ...found[0][1] };
};
const ofType = async (page, type) =>
  Object.entries(await layers(page)).filter(([, layer]) => layer.type === type).map(([id, layer]) => ({ id, ...layer }));

const selection = (page) => page.evaluate(() => window.design.store.selection);

// From a place in the design to one on the screen
const toScreen = (page, x, y) =>
  page.evaluate(([x, y]) => {
    const { stage } = window.design;
    const { left, top } = stage.box;
    const at = stage.toStage({ x, y });
    return { x: at.x + left, y: at.y + top };
  }, [x, y]);

const clickAt = async (page, x, y, { holding, ...options } = {}) => {
  const at = await toScreen(page, x, y);
  if (holding) await page.keyboard.down(holding);
  await page.mouse.click(at.x, at.y, options);
  if (holding) await page.keyboard.up(holding);
};
const doubleClickAt = async (page, x, y) => {
  const at = await toScreen(page, x, y);
  await page.mouse.dblclick(at.x, at.y);
};

// Drags in steps, like a hand does. With `hold`, the button stays down.
const drag = async (page, from, to, { hold = false, steps = 8 } = {}) => {
  const [a, b] = [await toScreen(page, ...from), await toScreen(page, ...to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps });
  if (!hold) await page.mouse.up();
};

const draw = async (page, key, from, to) => {
  await page.keyboard.press(key);
  await page.keyboard.down("ControlOrMeta"); // Without lining up to others
  await drag(page, from, to);
  await page.keyboard.up("ControlOrMeta");
  if (key === "t") await page.keyboard.press("Escape");
  const [id] = await selection(page);
  return id;
};

// Puts layers in the design without going through the screen, to start a test from
const add = (page, added) =>
  page.evaluate((added) => {
    const change = Object.fromEntries(Object.entries(added).map(([id, layer], i) => [id, { new: { order: `V${String.fromCharCode(66 + i)}`, ...layer } }]));
    window.design.store.commit(change);
  }, added);

const setting = (page, name) => page.locator("#settings").getByLabel(name, { exact: true });
const row = (page, name) => page.locator("#layer-list").getByRole("treeitem").filter({ hasText: name });

module.exports = {
  add, clickAt, doubleClickAt, drag, draw, layers, named, newDesign, ofType, openDesign, row, selection, setting, toScreen,
};
