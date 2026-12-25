const { expect, test } = require("@playwright/test");
const { saved } = require("./helpers");
const {
  add, clickAt, doubleClickAt, drag, draw, layers, named, newDesign, ofType, selection, toScreen,
} = require("./design_helpers");

const RECT = { type: "rect", parent: "page", fill: "#ff0000", x: 100, y: 100, w: 200, h: 100 };

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => expect.soft(error.message).toBe("no errors"));
  await newDesign(page);
});

test("draws layers of every kind, which are there after a reload", async ({ page }) => {
  const rect = await draw(page, "r", [100, 100], [300, 200]);
  await expect(page.getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true");
  const ellipse = await draw(page, "o", [400, 100], [500, 200]);
  const frame = await draw(page, "f", [100, 300], [500, 600]);
  const inner = await draw(page, "r", [150, 350], [250, 450]);
  const text = await draw(page, "t", [600, 100], [900, 140]);
  const design = await layers(page);
  expect(design[rect]).toMatchObject({ type: "rect", parent: "page", x: 100, y: 100, w: 200, h: 100 });
  expect(design[ellipse]).toMatchObject({ type: "ellipse", w: 100, h: 100 });
  expect(design[inner]).toMatchObject({ parent: frame, x: 50, y: 50 });
  expect(text).toBeUndefined(); // Nothing was typed in it
  await saved(page);
  await page.reload();
  await saved(page);
  expect(await layers(page)).toEqual(design);
});

test("a click with a tool makes something of a usual size", async ({ page }) => {
  await page.keyboard.press("r");
  await clickAt(page, 300, 300);
  const [rect] = await ofType(page, "rect");
  expect(rect).toMatchObject({ x: 300, y: 300, w: 100, h: 100 });
  await page.keyboard.press("t");
  await clickAt(page, 600, 300);
  await page.keyboard.type("Hello");
  await page.keyboard.press("Escape");
  const [text] = await ofType(page, "text");
  expect(text).toMatchObject({ text: "Hello", parent: "page" });
  // Making and typing it is one step.
  await page.keyboard.press("ControlOrMeta+z");
  expect(await ofType(page, "text")).toEqual([]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(await ofType(page, "text")).toHaveLength(1);
});

test("Escape stops drawing, moving and resizing", async ({ page }) => {
  await page.keyboard.press("r");
  await drag(page, [100, 100], [300, 200], { hold: true });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await ofType(page, "rect")).toEqual([]);
  await page.keyboard.press("v");

  await add(page, { a: RECT });
  await drag(page, [150, 150], [500, 500], { hold: true });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await clickAt(page, 150, 150);
  await drag(page, [300, 200], [500, 500], { hold: true });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await layers(page)).a).toEqual({ ...RECT, order: "VB" });
});

test("moves with the mouse and the arrows, and each move is one step to undo", async ({ page }) => {
  await add(page, { a: RECT });
  await page.keyboard.down("ControlOrMeta");
  await clickAt(page, 150, 150);
  await drag(page, [150, 150], [350, 250]);
  await page.keyboard.up("ControlOrMeta");
  expect((await layers(page)).a).toMatchObject({ x: 300, y: 200 });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  expect((await layers(page)).a).toMatchObject({ x: 302, y: 210 });
  await page.keyboard.press("ControlOrMeta+z");
  expect((await layers(page)).a).toMatchObject({ x: 300, y: 200 });
  await page.keyboard.press("ControlOrMeta+z");
  expect((await layers(page)).a).toMatchObject({ x: 100, y: 100 });
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect((await layers(page)).a).toMatchObject({ x: 300, y: 200 });
});

test("lines up with others while moving", async ({ page }) => {
  await add(page, { a: RECT, b: { ...RECT, x: 500, y: 400 } });
  await drag(page, [150, 150], [553, 147], { hold: true });
  await expect(page.locator("#overlay .guide").first()).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("#overlay .guide")).toHaveCount(0);
  expect((await layers(page)).a).toMatchObject({ x: 500 });
});

test("Shift keeps a move straight, and Alt leaves a copy", async ({ page }) => {
  await add(page, { a: RECT });
  await page.keyboard.down("Shift");
  await drag(page, [150, 150], [450, 190], { hold: true });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect((await layers(page)).a.y).toBe(100);

  const { x } = (await layers(page)).a;
  await page.keyboard.down("Alt");
  await drag(page, [x + 50, 150], [x + 50, 450], { hold: true });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const rects = await ofType(page, "rect");
  expect(rects).toHaveLength(2);
  expect(rects.find(({ id }) => id === "a")).toMatchObject({ x, y: 100 });
  expect(rects.find(({ id }) => id !== "a").y).toBeGreaterThan(380);
  expect(await selection(page)).toEqual([rects.find(({ id }) => id !== "a").id]);
});

test("resizes from every side, with Shift in proportion and with Alt from the middle", async ({ page }) => {
  await add(page, { a: RECT });
  await clickAt(page, 150, 150);
  await page.keyboard.down("ControlOrMeta");
  await drag(page, [300, 200], [400, 300]);
  expect((await layers(page)).a).toMatchObject({ x: 100, y: 100, w: 300, h: 200 });
  await drag(page, [100, 100], [50, 60]);
  expect((await layers(page)).a).toMatchObject({ x: 50, y: 60, w: 350, h: 240 });
  await drag(page, [400, 180], [350, 180]);
  expect((await layers(page)).a).toMatchObject({ x: 50, w: 300, h: 240 });
  await page.keyboard.up("ControlOrMeta");

  await page.keyboard.down("Shift");
  await drag(page, [350, 300], [650, 310]);
  await page.keyboard.up("Shift");
  const { w, h } = (await layers(page)).a;
  expect(w / h).toBeCloseTo(300 / 240, 1);

  await page.keyboard.down("Alt");
  await drag(page, [50, 60 + h / 2], [80, 60 + h / 2]);
  await page.keyboard.up("Alt");
  expect((await layers(page)).a.w).toBeLessThan(w - 50);
});

test("can be dragged through itself while resizing", async ({ page }) => {
  await add(page, { a: RECT });
  await clickAt(page, 150, 150);
  await page.keyboard.down("ControlOrMeta");
  await drag(page, [300, 200], [50, 50]);
  await page.keyboard.up("ControlOrMeta");
  expect((await layers(page)).a).toMatchObject({ w: 50, h: 50, x: 50, y: 50 });
});

test("goes into a frame and out of it", async ({ page }) => {
  await add(page, {
    frame: { type: "frame", parent: "page", x: 500, y: 200, w: 500, h: 400, fill: "#eeeeee" },
    a: { ...RECT, order: "VZ" },
  });
  await page.keyboard.down("ControlOrMeta");
  await clickAt(page, 150, 150);
  await drag(page, [150, 150], [650, 350]);
  expect((await layers(page)).a).toMatchObject({ parent: "frame", x: 100, y: 100 });
  await drag(page, [650, 350], [150, 350]);
  await page.keyboard.up("ControlOrMeta");
  expect((await layers(page)).a).toMatchObject({ parent: "page", x: 100, y: 300 });
});

test("gets a place between others in a layout", async ({ page }) => {
  const item = { type: "rect", parent: "list", w: 100, h: 100, fill: "#00ff00" };
  await add(page, {
    list: { type: "frame", layout: "column", gap: 20, padX: 20, padY: 20, parent: "page", x: 500, y: 100, w: 300, sh: "hug", fill: "#eeeeee" },
    one: { ...item, name: "One" },
    two: { ...item, name: "Two" },
    a: { ...RECT, w: 80, h: 80, name: "New", order: "VZ" },
  });
  await drag(page, [140, 140], [600, 232], { hold: true });
  await expect(page.locator("#overlay .slot")).toBeVisible();
  await page.mouse.up();
  const order = () => page.evaluate(() => window.design.store.node("list").children.map(({ layer }) => layer.name));
  expect(await order()).toEqual(["One", "New", "Two"]);
  // Another place in the same layout
  await drag(page, [550, 150], [550, 435]);
  expect(await order()).toEqual(["New", "Two", "One"]);
  // The arrows go to the next place there.
  await page.keyboard.press("ArrowUp");
  expect(await order()).toEqual(["New", "One", "Two"]);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await named(page, "New")).parent).toBe("page");
});

test("selects what's inside with a double click, Enter and Ctrl", async ({ page }) => {
  await add(page, {
    outer: { type: "frame", parent: "page", x: 100, y: 100, w: 600, h: 400, fill: "#eeeeee" },
    inner: { type: "frame", parent: "outer", x: 100, y: 100, w: 300, h: 200, fill: "#dddddd" },
    a: { ...RECT, parent: "inner", x: 50, y: 50, w: 100, h: 50 },
    b: { ...RECT, parent: "inner", x: 170, y: 50, w: 100, h: 50 },
  });
  await clickAt(page, 280, 270);
  expect(await selection(page)).toEqual(["outer"]);
  await doubleClickAt(page, 280, 270);
  expect(await selection(page)).toEqual(["inner"]);
  await doubleClickAt(page, 280, 270);
  expect(await selection(page)).toEqual(["a"]);
  // What's next to it is now one click away.
  await clickAt(page, 400, 270);
  expect(await selection(page)).toEqual(["b"]);
  await page.keyboard.press("Escape");
  expect(await selection(page)).toEqual(["inner"]);
  await page.keyboard.press("Enter");
  expect(await selection(page)).toEqual(["a", "b"]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  expect(await selection(page)).toEqual([]);
  await clickAt(page, 280, 270, { holding: "ControlOrMeta" });
  expect(await selection(page)).toEqual(["a"]);
  await page.keyboard.press("Tab");
  expect(await selection(page)).toEqual(["b"]);
});

test("selects several with Shift and by dragging around them", async ({ page }) => {
  await add(page, { a: RECT, b: { ...RECT, x: 400 }, c: { ...RECT, x: 700, y: 500 } });
  await clickAt(page, 150, 150);
  await clickAt(page, 450, 150, { holding: "Shift" });
  expect(await selection(page)).toEqual(["a", "b"]);
  await clickAt(page, 150, 150, { holding: "Shift" });
  expect(await selection(page)).toEqual(["b"]);
  await drag(page, [50, 50], [650, 250]);
  expect(await selection(page)).toEqual(["a", "b"]);
  // Several move and are resized as one.
  await page.keyboard.down("ControlOrMeta");
  await drag(page, [150, 150], [150, 350]);
  expect((await layers(page)).a).toMatchObject({ x: 100, y: 300 });
  expect((await layers(page)).b).toMatchObject({ x: 400, y: 300 });
  await drag(page, [600, 400], [1100, 500]);
  await page.keyboard.up("ControlOrMeta");
  expect((await layers(page)).a).toMatchObject({ x: 100, w: 400, h: 200 });
  expect((await layers(page)).b).toMatchObject({ x: 700, w: 400, h: 200 });
  await page.keyboard.press("Delete");
  expect(Object.keys(await layers(page)).sort()).toEqual(["c", "page"]);
});

test("zooms to the pointer, scrolls, and shows everything", async ({ page }) => {
  const at = await toScreen(page, 640, 400);
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -40);
  await page.keyboard.up("Control");
  const after = await toScreen(page, 640, 400);
  expect(Math.hypot(after.x - at.x, after.y - at.y)).toBeLessThan(1);
  await page.mouse.wheel(50, 30);
  const scrolled = await toScreen(page, 640, 400);
  expect(scrolled.x).toBeCloseTo(after.x - 50, 0);
  expect(scrolled.y).toBeCloseTo(after.y - 30, 0);
  // The space bar and the hand move the canvas.
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(at.x + 100, at.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  expect((await toScreen(page, 640, 400)).x).toBeCloseTo(scrolled.x + 100, 0);
  expect(await selection(page)).toEqual([]);
  await page.keyboard.press("ControlOrMeta+0");
  await expect(page.locator("#zoom")).toContainText("100%");
  await page.keyboard.press("Shift+1");
  await expect(page.locator("#world [data-id=page]")).toBeInViewport({ ratio: 1 });
});

test("types in a text where it is", async ({ page }) => {
  await add(page, { t: { type: "text", parent: "page", x: 100, y: 100, w: 400, text: "Hello world", size: 32 } });
  await doubleClickAt(page, 140, 120);
  await page.keyboard.type("Goodbye"); // The word under the pointer is selected
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two 👩‍💻 lines");
  expect((await layers(page)).t.text).toBe("Goodbye world\ntwo 👩‍💻 lines");
  // Letters aren't shortcuts here, and Backspace doesn't delete the layer.
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  expect((await layers(page)).t.text).toBe("Goodbye world\ntwo 👩‍💻 line");
  expect(await selection(page)).toEqual(["t"]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await clickAt(page, 900, 700);
  expect((await layers(page)).t).toBeUndefined(); // It would be invisible
  await page.keyboard.press("ControlOrMeta+z");
  expect((await layers(page)).t).toBeDefined();
});

test("groups, takes groups apart, and changes what's in front", async ({ page }) => {
  await add(page, { a: RECT, b: { ...RECT, x: 200, fill: "#0000ff" }, c: { ...RECT, x: 700 } });
  await clickAt(page, 150, 150);
  await clickAt(page, 390, 150, { holding: "Shift" });
  await page.keyboard.press("ControlOrMeta+g");
  const [group] = await selection(page);
  expect((await layers(page))[group]).toMatchObject({ type: "frame", x: 100, y: 100, w: 300, h: 100 });
  expect((await layers(page)).b).toMatchObject({ parent: group, x: 100, y: 0 });
  await page.keyboard.press("ControlOrMeta+Shift+g");
  expect((await layers(page))[group]).toBeUndefined();
  expect((await layers(page)).b).toMatchObject({ parent: "page", x: 200, y: 100 });

  const front = () => page.evaluate(() => window.design.store.node("page").children.map(({ id }) => id));
  await clickAt(page, 750, 150);
  await clickAt(page, 150, 150);
  await page.keyboard.press("ControlOrMeta+]");
  expect(await front()).toEqual(["b", "a", "c"]);
  await clickAt(page, 390, 150);
  await page.keyboard.press("ControlOrMeta+]");
  expect(await front()).toEqual(["a", "b", "c"]);
});

test("a page is moved by its name", async ({ page }) => {
  await page.getByRole("button", { name: "Add page" }).click();
  const added = (await selection(page))[0];
  expect((await layers(page))[added]).toMatchObject({ name: "Page 2", x: 1360, y: 0 });
  await page.keyboard.press("Shift+1");
  const label = await page.locator(`[data-label="${added}"]`).boundingBox();
  await page.mouse.move(label.x + 10, label.y + 10);
  await page.mouse.down();
  await page.mouse.move(label.x + 60, label.y + 110, { steps: 5 });
  await page.mouse.up();
  const { x, y, parent } = (await layers(page))[added];
  expect(x).toBeGreaterThan(1400);
  expect(y).toBeGreaterThan(100);
  expect(parent).toBeUndefined();
  // Dragging in a page selects instead.
  const before = await layers(page);
  await drag(page, [200, 200], [500, 500]);
  expect(await layers(page)).toEqual(before);
});

test("what's in a selected page is dragged right away", async ({ page }) => {
  await add(page, { a: RECT });
  await clickAt(page, 900, 700);
  expect(await selection(page)).toEqual(["page"]);
  await page.keyboard.down("ControlOrMeta");
  await drag(page, [150, 150], [450, 350]);
  await page.keyboard.up("ControlOrMeta");
  expect((await layers(page)).a).toMatchObject({ x: 400, y: 300 });
});

test("a page can't be grouped or made reusable by accident", async ({ page }) => {
  await clickAt(page, 900, 700);
  const before = await layers(page);
  await page.keyboard.press("ControlOrMeta+g");
  await page.keyboard.press("ControlOrMeta+Alt+k");
  expect(await layers(page)).toEqual(before);
});

test("shortcuts work right after using a button", async ({ page }) => {
  await page.getByRole("button", { name: "Insert" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Insert" })).toBeHidden();
  await page.keyboard.press("r");
  await expect(page.locator("#stage")).toHaveAttribute("data-tool", "rect");
});
