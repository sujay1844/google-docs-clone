const { test, expect } = require("@playwright/test");
const { add, clickAt, doubleClickAt, drag, layers, named, newDesign, ofType, openDesign, row, selection, setting, toScreen } = require("./design_helpers");

// What people do first: change the website that's there to start with, by mouse and by hand.

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PHONE = { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true };
const START = { type: "rect", x: 100, y: 100, w: 100, h: 100, fill: "#ff0000", parent: "page" };

const sections = (page) =>
  page.evaluate(() => window.design.store.tree.roots.map((root) => root.children.map(({ layer }) => layer.name)));
const boxOf = (page, name) =>
  page.evaluate((name) => {
    const { store, stage } = window.design;
    const node = [...store.tree.nodes.values()].find(({ layer }) => layer.name === name);
    return stage.rectOf(document.querySelector(`#world [data-id="${node.id}"]`));
  }, name);
const NAMES = ["Header", "Opening", "Three features", "Quote", "Call to action", "Footer"];

test("sections change places by dragging them", async ({ page }) => {
  await newDesign(page, "Website");
  await page.waitForTimeout(300);
  expect(await sections(page)).toEqual([NAMES]);
  // Every height above the middle of a section is a place before it, never in it.
  for (const part of [0.1, 0.3, 0.45]) {
    const [quote, features] = [await boxOf(page, "Quote"), await boxOf(page, "Three features")];
    await drag(page, [40, quote.top + 20], [40, features.top + (features.bottom - features.top) * part]);
    expect(await sections(page)).toEqual([["Header", "Opening", "Quote", "Three features", "Call to action", "Footer"]]);
    await page.getByRole("button", { name: "Undo" }).click();
    expect(await sections(page)).toEqual([NAMES]);
  }
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await page.getByRole("button", { name: "Redo" }).click();
  expect((await sections(page))[0][2]).toBe("Quote");
});

test("a section stays on its page, unless someone holds Ctrl", async ({ page }) => {
  await newDesign(page, "Website");
  await page.waitForTimeout(300);
  const quote = await boxOf(page, "Quote");
  await drag(page, [40, quote.top + 20], [-60, quote.top - 1200]);
  expect(await sections(page)).toEqual([["Quote", ...NAMES.filter((name) => name !== "Quote")]]);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.down("ControlOrMeta");
  await clickAt(page, 40, quote.top + 20);
  await drag(page, [40, quote.top + 20], [-60, quote.top]);
  await page.keyboard.up("ControlOrMeta");
  expect(await sections(page)).toHaveLength(2);
});

test("a frame on the canvas goes in a page by its name", async ({ page }) => {
  await newDesign(page);
  await add(page, {
    card: { type: "frame", name: "Card", x: 1400, y: 100, w: 300, h: 200, fill: "#eeeeee" },
    other: { type: "frame", name: "Other", x: 1400, y: 500, w: 1280, h: 700, fill: "#ffffff" },
  });
  await page.keyboard.press("Shift+Digit1");
  await drag(page, [1420, 90], [400, 300]);
  expect((await layers(page)).card.parent).toBe("page");
  // Pages stay next to each other.
  await drag(page, [1420, 490], [600, 200]);
  expect((await layers(page)).other.parent).toBeUndefined();
});

test("a double click on a text is enough to change it", async ({ page }) => {
  await newDesign(page, "Website");
  await page.waitForTimeout(300);
  const { left, top } = await boxOf(page, "Headline");
  await doubleClickAt(page, left + 30, top + 30);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Bread");
  await page.keyboard.press("Escape");
  expect((await named(page, "Headline")).text).toBe("Bread");
});

test("a picture goes where there's a place for one", async ({ page }) => {
  await newDesign(page, "Website");
  await page.waitForTimeout(300);
  const before = Object.keys(await layers(page)).length;
  const { left, top } = await boxOf(page, "Picture");
  await clickAt(page, left + 50, top + 50, { holding: "ControlOrMeta" });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: Buffer.from(PIXEL, "base64") });
  await expect.poll(async () => (await named(page, "Picture")).image).toMatch(/^\/images\//);
  const picture = await named(page, "Picture");
  expect(picture.fill).toBeUndefined();
  expect(picture.radius).toBe(20);
  expect(Object.keys(await layers(page))).toHaveLength(before);
  await expect(page.locator(`#world img[data-id="${picture.id}"]`)).toBeVisible();
});

test("sections find a place on a page without a layout", async ({ page }) => {
  await newDesign(page);
  await add(page, { a: { ...START, y: 40 }, b: { ...START, y: 700 } });
  const insert = async (name) => {
    await page.getByRole("button", { name: "Insert" }).click();
    await page.getByRole("dialog", { name: "Insert" }).getByRole("button", { name, exact: true }).click();
  };
  await insert("Header");
  const header = await boxOf(page, "Header");
  expect(header.top).toBeCloseTo(0);
  const { a, b } = await layers(page);
  expect(a.y).toBeGreaterThanOrEqual(Math.floor(header.bottom));
  expect(b.y - a.y).toBe(660);
  await insert("Three features");
  const features = await boxOf(page, "Three features");
  expect(features.top).toBeGreaterThanOrEqual(b.y + 100);
  expect((await layers(page)).page.h).toBeGreaterThanOrEqual(Math.floor(features.bottom));
});

test("a long line continues below at the edge of the page", async ({ page }) => {
  await newDesign(page);
  await page.keyboard.press("t");
  await clickAt(page, 900, 200);
  await page.keyboard.type("We bake bread every morning, and there is always some left for people who get up late");
  const [text] = await ofType(page, "text");
  expect(text.sw).toBeUndefined();
  expect(text.x + text.w).toBeLessThan(1280);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  expect(await ofType(page, "text")).toEqual([]);
});

test("the words on a button of your own stay in the middle", async ({ page }) => {
  await newDesign(page);
  await add(page, {
    box: { ...START, w: 300, h: 80 },
    label: { type: "text", text: "Go", sw: "hug", sh: "hug", parent: "page", x: 110, y: 110 },
  });
  await clickAt(page, 380, 170);
  await clickAt(page, 115, 120, { holding: "Shift" });
  await page.getByRole("button", { name: "Align centers" }).click();
  await page.getByRole("button", { name: "Align middles" }).click();
  await page.keyboard.press("ControlOrMeta+g");
  const middle = () => page.locator("#world [data-id=label]").evaluate((element) => {
    const [own, outer] = [element, element.parentElement].map((element) => element.getBoundingClientRect());
    return (own.left + own.right - outer.left - outer.right) / 2;
  });
  expect(Math.abs(await middle())).toBeLessThan(1);
  await page.evaluate(() => window.design.store.commit({ label: { text: [{ retain: 2 }, { insert: " somewhere else" }] } }));
  expect(Math.abs(await middle())).toBeLessThan(1);
});

test("a new page is shown whole, with its name ready to change", async ({ page }) => {
  await newDesign(page);
  await page.getByRole("button", { name: "Add page" }).click();
  await page.keyboard.type("About");
  await page.keyboard.press("Enter");
  await expect(row(page, "About")).toBeVisible();
  const { id } = await named(page, "About");
  const [box, stage] = [await page.locator(`#world [data-id="${id}"]`).boundingBox(), await page.locator("#stage").boundingBox()];
  expect(box.x).toBeGreaterThanOrEqual(stage.x);
  expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
  expect(Object.values(await layers(page)).filter(({ type }) => type === "frame")).toHaveLength(2);
});

test("a comment can be typed right away, and be seen again later", async ({ page }) => {
  await newDesign(page);
  await add(page, { a: START });
  await clickAt(page, 150, 150);
  await page.keyboard.press("c");
  await clickAt(page, 150, 150);
  await page.keyboard.type("Too rred");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#comment-popover textarea")).toHaveValue("Too rre");
  expect((await layers(page)).a).toBeDefined();
  await page.locator("#comment-popover").getByRole("button", { name: "Comment" }).click();
  await page.locator("#comment-popover").getByRole("button", { name: "Resolve" }).click();
  await expect(page.locator("#overlay .pin")).toHaveCount(0);
  await page.getByLabel("Design menu").click();
  await page.getByRole("button", { name: "Show resolved comments" }).click();
  await expect(page.locator("#overlay .pin.resolved")).toHaveCount(1);
});

test("Space still scrolls after zooming with the buttons", async ({ page }) => {
  await newDesign(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const at = await toScreen(page, 300, 300);
  const before = await page.evaluate(() => window.design.stage.x);
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(at.x + 50, at.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  expect(await page.evaluate(() => window.design.stage.x)).toBeCloseTo(before + 50, 0);
});

test("colors have names", async ({ page }) => {
  await newDesign(page);
  await add(page, { a: START });
  await clickAt(page, 150, 150);
  await setting(page, "Fill, as a code").fill("orange");
  await page.keyboard.press("Enter");
  expect((await layers(page)).a.fill).toBe("#ffa500");
  await setting(page, "Fill, as a code").fill("something");
  await page.keyboard.press("Enter");
  expect((await layers(page)).a.fill).toBe("#ffa500");
});

test("writing, comments, deleting and undoing work with fingers", async ({ page, browser }) => {
  const path = await newDesign(page);
  await add(page, { a: { ...START, w: 300, h: 300 } });
  const phone = await openDesign(browser, path, PHONE);
  await phone.waitForTimeout(300);
  const tap = async (x, y) => {
    const at = await toScreen(phone, x, y);
    await phone.touchscreen.tap(at.x, at.y);
  };
  // Playwright's taps leave out what a phone does next, which is a press of a mouse button.
  await phone.getByRole("button", { name: "Text", exact: true }).tap();
  await tap(500, 200);
  await phone.waitForTimeout(100);
  await phone.keyboard.type("Hello");
  await phone.waitForTimeout(100);
  expect((await ofType(phone, "text"))[0].text).toBe("Hello");

  await phone.getByRole("button", { name: "Comment", exact: true }).tap();
  await tap(700, 600);
  await phone.waitForTimeout(100);
  await phone.keyboard.type("Nice");
  await expect(phone.locator("#comment-popover textarea")).toHaveValue("Nice");
  await phone.locator("#comment-popover").getByRole("button", { name: "Cancel" }).tap();

  await tap(250, 250);
  expect(await selection(phone)).toEqual(["a"]);
  await phone.getByRole("button", { name: "Settings" }).tap();
  await phone.getByRole("button", { name: "More", exact: true }).tap();
  await phone.getByRole("menuitem", { name: "Delete" }).tap();
  expect((await layers(phone)).a).toBeUndefined();
  await phone.getByRole("button", { name: "Undo" }).tap();
  expect((await layers(phone)).a).toBeDefined();

  // Holding a finger on something opens its menu, which stays when the finger goes.
  const touch = await phone.context().newCDPSession(phone);
  const { x, y } = await toScreen(phone, 250, 150);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await phone.waitForTimeout(700);
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await phone.waitForTimeout(100);
  await expect(phone.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
});
