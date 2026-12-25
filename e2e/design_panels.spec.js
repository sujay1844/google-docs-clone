const { expect, test } = require("@playwright/test");
const { saved } = require("./helpers");
const {
  add, clickAt, doubleClickAt, drag, layers, named, newDesign, ofType, row, selection, setting,
} = require("./design_helpers");

const RECT = { type: "rect", parent: "page", fill: "#ff0000", x: 100, y: 100, w: 200, h: 100 };
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => expect.soft(error.message).toBe("no errors"));
  await newDesign(page);
});

test("the list of layers selects, renames, hides, locks and moves them", async ({ page }) => {
  await add(page, {
    a: { ...RECT, name: "Back" },
    b: { ...RECT, name: "Front", x: 400 },
    box: { type: "frame", parent: "page", x: 700, y: 100, w: 300, h: 300, name: "Box", fill: "#dddddd" },
  });
  const names = () => page.locator("#layer-list .truncate").allTextContents();
  await expect.poll(names).toEqual(["Home", "Box", "Front", "Back"]);
  await row(page, "Front").click();
  expect(await selection(page)).toEqual(["b"]);

  await row(page, "Front").dblclick();
  await page.keyboard.type("Sun");
  await page.keyboard.press("Enter");
  expect((await layers(page)).b.name).toBe("Sun");

  await row(page, "Sun").hover();
  await row(page, "Sun").getByRole("button", { name: "Hide" }).click();
  await expect(page.locator("#world [data-id=b]")).toHaveCount(0);
  await row(page, "Sun").getByRole("button", { name: "Show" }).click();
  await expect(page.locator("#world [data-id=b]")).toBeVisible();

  await row(page, "Back").hover();
  await row(page, "Back").getByRole("button", { name: "Lock" }).click();
  await clickAt(page, 150, 150);
  expect(await selection(page)).toEqual(["page"]); // It lets clicks through
  await row(page, "Back").getByRole("button", { name: "Unlock" }).click();

  // Dragging in the list: into a frame, and in front of another
  await row(page, "Sun").dragTo(row(page, "Box"));
  expect((await layers(page)).b).toMatchObject({ parent: "box" });
  await expect.poll(names).toEqual(["Home", "Box", "Sun", "Back"]);
  await row(page, "Back").dragTo(row(page, "Box"), { targetPosition: { x: 60, y: 2 } });
  await expect.poll(names).toEqual(["Home", "Back", "Box", "Sun"]);
});

test("the list works with the keyboard", async ({ page }) => {
  await add(page, { a: { ...RECT, name: "One" }, b: { ...RECT, name: "Two" } });
  await row(page, "Home").click();
  await page.keyboard.press("ArrowDown");
  expect(await selection(page)).toEqual(["b"]);
  await page.keyboard.press("ArrowDown");
  expect(await selection(page)).toEqual(["a"]);
  await page.keyboard.press("ArrowLeft");
  expect(await selection(page)).toEqual(["page"]);
  await page.keyboard.press("ArrowLeft");
  await expect(row(page, "One")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(row(page, "One")).toBeVisible();
});

test("settings change what's selected", async ({ page }) => {
  await add(page, { a: RECT });
  await clickAt(page, 150, 150);
  await setting(page, "Width").fill("320");
  await page.keyboard.press("Enter");
  await setting(page, "Distance from the side").fill("40");
  await setting(page, "Round corners").fill("12"); // Leaving a field saves it too
  await setting(page, "Fill, as a code").fill("0f0");
  await page.keyboard.press("Enter");
  await setting(page, "Shadow").selectOption("Large");
  await page.getByRole("button", { name: "Add border" }).click();
  await setting(page, "Border width").fill("4");
  await page.keyboard.press("Tab");
  expect((await layers(page)).a).toMatchObject({ w: 320, x: 40, radius: 12, fill: "#00ff00", shadow: "large", border: "#0f172a", borderWidth: 4 });
  await page.getByRole("button", { name: "Remove border" }).click();
  expect((await layers(page)).a.border).toBeUndefined();

  // What isn't possible goes back to what it was.
  await setting(page, "Fill, as a code").fill("blue-ish");
  await page.keyboard.press("Enter");
  await expect(setting(page, "Fill, as a code")).toHaveValue("#00ff00");
  await setting(page, "Width").fill("");
  await page.keyboard.press("Enter");
  await expect(setting(page, "Width")).toHaveValue("320");
  await setting(page, "Width").fill("999");
  await page.keyboard.press("Escape");
  await expect(setting(page, "Width")).toHaveValue("320");
  expect((await layers(page)).a.w).toBe(320);
});

test("a click elsewhere while a field is open changes the right layer", async ({ page }) => {
  await add(page, { a: RECT, b: { ...RECT, x: 500 } });
  await clickAt(page, 150, 150);
  await setting(page, "Width").fill("150");
  await clickAt(page, 550, 150);
  const design = await layers(page);
  expect(design.a.w).toBe(150);
  expect(design.b.w).toBe(200);
  expect(await selection(page)).toEqual(["b"]);
  await expect(setting(page, "Width")).toHaveValue("200");
});

test("several layers show what they share, and change together", async ({ page }) => {
  await add(page, { a: RECT, b: { ...RECT, x: 500, w: 50, fill: "#0000ff" } });
  await clickAt(page, 150, 150);
  await clickAt(page, 520, 150, { holding: "Shift" });
  await expect(setting(page, "Width")).toHaveAttribute("placeholder", "Mixed");
  await expect(setting(page, "Height")).toHaveValue("100");
  await expect(setting(page, "Fill, as a code")).toHaveAttribute("placeholder", "Mixed");
  await setting(page, "Height").fill("60");
  await page.keyboard.press("Enter");
  let design = await layers(page);
  expect([design.a.h, design.b.h, design.a.w, design.b.w]).toEqual([60, 60, 200, 50]);
  await page.getByRole("button", { name: "Align left" }).click();
  design = await layers(page);
  expect([design.a.x, design.b.x]).toEqual([100, 100]);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await layers(page)).b.x).toBe(500);
});

test("dragging a slider is one step to undo", async ({ page }) => {
  await add(page, { a: RECT });
  await clickAt(page, 150, 150);
  const { x, y, width, height } = await setting(page, "Opacity").boundingBox();
  await page.mouse.move(x + width - 8, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 6 });
  await expect(page.locator("#world [data-id=a]")).not.toHaveCSS("opacity", "1");
  await page.mouse.up();
  expect((await layers(page)).a.opacity).toBeCloseTo(0.5, 1);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await layers(page)).a.opacity).toBeUndefined();
});

test("a frame gets a layout, and what's in it keeps its order", async ({ page }) => {
  await add(page, {
    f: { type: "frame", parent: "page", x: 100, y: 100, w: 600, h: 300, fill: "#eeeeee" },
    a: { ...RECT, parent: "f", x: 300, y: 50, w: 100, name: "Right" },
    b: { ...RECT, parent: "f", x: 50, y: 60, w: 100, name: "Left" },
  });
  await clickAt(page, 130, 380);
  expect(await selection(page)).toEqual(["f"]);
  await page.locator("#settings").getByRole("button", { name: "Row" }).click();
  expect(await page.evaluate(() => window.design.store.node("f").children.map(({ layer }) => layer.name))).toEqual(["Left", "Right"]);
  await setting(page, "Space between").fill("40");
  await page.keyboard.press("Enter");
  await expect(async () => {
    const [left, right] = await page.evaluate(() => ["b", "a"].map((id) => window.design.stage.rectOf(document.querySelector(`#world [data-id=${id}]`))));
    expect(right.left - left.right).toBeCloseTo(40, 0);
  }).toPass({ timeout: 2000 });
  await page.locator("#settings").getByRole("button", { name: "Column" }).click();
  await page.locator("#settings").getByRole("button", { name: "Free" }).click();
  expect((await layers(page)).f.layout ?? "free").toBe("free");
});

test("stays at the side it's pinned to when its frame gets wider", async ({ page }) => {
  await add(page, {
    f: { type: "frame", parent: "page", x: 100, y: 100, w: 600, h: 300, fill: "#eeeeee" },
    a: { ...RECT, parent: "f", x: 380, y: 50, w: 200 },
  });
  await clickAt(page, 550, 200, { holding: "ControlOrMeta" });
  await setting(page, "Which side it stays at when its frame gets wider").selectOption("Right");
  const right = () => page.evaluate(() => {
    const at = (id) => window.design.stage.rectOf(document.querySelector(`#world [data-id=${id}]`));
    return at("f").right - at("a").right;
  });
  expect(await right()).toBeCloseTo(20, 0);
  await page.keyboard.press("Escape");
  await setting(page, "Width").fill("900");
  await page.keyboard.press("Enter");
  expect(await right()).toBeCloseTo(20, 0);
});

test("copies, cuts and pastes layers, text and pictures", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await add(page, { a: { ...RECT, name: "Original" } });
  await clickAt(page, 150, 150);
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  let rects = await ofType(page, "rect");
  expect(rects).toHaveLength(2);
  expect(rects.every(({ parent, w, h, fill }) => parent === "page" && w === 200 && h === 100 && fill === "#ff0000")).toBe(true);
  await page.keyboard.press("ControlOrMeta+x");
  expect(await ofType(page, "rect")).toHaveLength(1);
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.press("ControlOrMeta+d");
  rects = await ofType(page, "rect");
  expect(rects).toHaveLength(3);

  // Into a design in another tab
  const other = await context.newPage();
  await newDesign(other);
  await other.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await ofType(other, "rect")).length).toBe(1);

  await page.bringToFront();
  await page.evaluate(() => navigator.clipboard.writeText("From\nelsewhere"));
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await ofType(page, "text")).map(({ text }) => text)).toEqual(["From\nelsewhere"]);

  await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  }, PIXEL);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await ofType(page, "image")).length).toBe(1);
  expect((await ofType(page, "image"))[0].image).toMatch(/^\/images\//);
});

test("adds pictures from a file and by dropping them", async ({ page }) => {
  const file = { name: "dot.png", mimeType: "image/png", buffer: Buffer.from(PIXEL, "base64") };
  await page.locator("#picture-file").setInputFiles(file);
  // Choosing files only does something after the button was used.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Picture" }).click();
  await (await chooser).setFiles(file);
  await expect.poll(async () => (await ofType(page, "image")).length).toBeGreaterThan(0);
  const count = (await ofType(page, "image")).length;
  const { x, y } = await page.locator("#stage").boundingBox();
  await page.evaluate(([data, x, y]) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], "dropped.png", { type: "image/png" }));
    document.getElementById("stage").dispatchEvent(new DragEvent("drop", { dataTransfer, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }, [PIXEL, x + 100, y + 200]);
  await expect.poll(async () => (await ofType(page, "image")).length).toBe(count + 1);
});

test("the menu of a layer does what it says", async ({ page }) => {
  await add(page, { a: { ...RECT, name: "Low" }, b: { ...RECT, x: 200, name: "High" } });
  const menu = page.getByRole("menu", { name: "Layer", exact: true });
  const choose = async (name) => {
    await clickAt(page, 110, 150, { button: "right" });
    await menu.getByRole("menuitem", { name }).click();
    await expect(menu).toBeHidden();
  };
  await choose("Duplicate");
  expect(await ofType(page, "rect")).toHaveLength(3);
  await page.keyboard.press("ControlOrMeta+z");
  await choose("Bring to front");
  const front = () => page.evaluate(() => window.design.store.node("page").children.at(-1).id);
  expect(await front()).toBe("a");
  await choose("Send to back");
  expect(await front()).toBe("b");
  await choose(/^Hide/);
  expect((await layers(page)).a.hidden).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await clickAt(page, 110, 150, { button: "right" });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await choose(/^Delete/);
  expect((await layers(page)).a).toBeUndefined();
});

test("inserts sections that make a page of an empty one", async ({ page }) => {
  const insert = async (name) => {
    await page.getByRole("button", { name: "Insert" }).click();
    await page.getByRole("dialog", { name: "Insert" }).getByRole("button", { name, exact: true }).click();
  };
  await insert("Header");
  await insert("Footer");
  await insert("Opening"); // After the selected one
  const names = await page.evaluate(() => window.design.store.node("page").children.map(({ layer }) => layer.name));
  expect(names).toEqual(["Header", "Footer", "Opening"]);
  expect((await layers(page)).page).toMatchObject({ layout: "column", sh: "hug" });
  await insert("Card");
  expect((await named(page, "Card")).parent).toBeTruthy();
  await saved(page);
});

test("parts change everywhere, and copies keep what's different", async ({ page }) => {
  await add(page, {
    f: { type: "frame", parent: "page", x: 100, y: 100, w: 300, h: 120, fill: "#eeeeee", name: "Badge" },
    t: { type: "text", parent: "f", x: 20, y: 20, w: 250, text: "Label", size: 24 },
  });
  await clickAt(page, 380, 200);
  await page.keyboard.press("ControlOrMeta+Alt+k");
  expect((await layers(page)).f.part).toBe(true);
  await page.getByRole("button", { name: "Add a copy" }).click();
  const [copy] = await ofType(page, "instance");
  expect(copy).toMatchObject({ of: "f", parent: "page" });
  const texts = () => page.locator("#world .layer.text").allTextContents();
  expect(await texts()).toEqual(["Label", "Label"]);

  await expect(page.getByRole("button", { name: "Go to the part" })).toBeVisible();

  // Another text in the copy
  await page.keyboard.press("Enter");
  expect(await selection(page)).toEqual([`${copy.id}/t`]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Mine");
  await page.keyboard.press("Escape");
  expect(await texts()).toEqual(["Label", "Mine"]);

  // The part changes: its color is new in the copy too, the text isn't.
  await clickAt(page, 380, 200);
  await setting(page, "Fill, as a code").fill("#123456");
  await page.keyboard.press("Enter");
  await expect(page.locator(`#world [data-id="${copy.id}"]`)).toHaveCSS("background-color", "rgb(18, 52, 86)");
  await doubleClickAt(page, 150, 135);
  await doubleClickAt(page, 150, 135);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("New");
  await page.keyboard.press("Escape");
  expect(await texts()).toEqual(["New", "Mine"]);

  await page.evaluate((id) => window.design.store.select([id]), copy.id);
  await page.getByRole("button", { name: "Undo what's different" }).click();
  expect(await texts()).toEqual(["New", "New"]);
  await page.getByRole("button", { name: "Make it separate" }).click();
  expect(await ofType(page, "instance")).toEqual([]);
  expect(await texts()).toEqual(["New", "New"]);
  await page.keyboard.press("ControlOrMeta+z");

  // Deleting the part leaves the copies as they are.
  await clickAt(page, 380, 200);
  await page.keyboard.press("Delete");
  expect(await texts()).toEqual(["New"]);
});

test("nothing can be put in a copy of a part", async ({ page }) => {
  await add(page, {
    f: { type: "frame", parent: "page", x: 100, y: 100, w: 300, h: 300, fill: "#eeeeee", part: true },
    i: { type: "instance", of: "f", parent: "page", x: 600, y: 100 },
    a: { ...RECT, y: 500, order: "VZ" },
  });
  await drag(page, [150, 550], [650, 200]);
  expect((await layers(page)).a.parent).toBe("page");
  // A part can't go in itself.
  await page.evaluate(() => window.design.store.select(["i"]));
  await drag(page, [700, 350], [250, 250]);
  expect((await layers(page)).i.parent).toBe("page");
});

test("a copy can lose what its part has, and get it back", async ({ page }) => {
  await add(page, {
    p: { type: "frame", parent: "page", part: true, name: "Tag", fill: "#ff0000", radius: 20, layout: "row", sw: "hug", padX: 10, x: 100, y: 100, h: 60 },
    l: { type: "text", parent: "p", text: "Hello", size: 32, sw: "hug" },
    c: { type: "instance", parent: "page", of: "p", x: 100, y: 300 },
  });
  await clickAt(page, 110, 310);
  expect(await selection(page)).toEqual(["c"]);
  await setting(page, "Round corners").fill("0");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Remove fill" }).click();
  await setting(page, "Width").fill("400");
  await page.keyboard.press("Enter");
  const look = (id) => page.locator(`#world [data-id=${id}]`).evaluate((element) => {
    const { borderRadius, backgroundColor } = getComputedStyle(element);
    return [element.offsetWidth, borderRadius, backgroundColor];
  });
  expect(await look("c")).toEqual([400, "0px", "rgba(0, 0, 0, 0)"]);
  expect((await look("p")).slice(1)).toEqual(["20px", "rgb(255, 0, 0)"]);
  await saved(page);
  await page.reload();
  await page.waitForFunction(() => window.design);
  expect(await look("c")).toEqual([400, "0px", "rgba(0, 0, 0, 0)"]);
  await clickAt(page, 110, 310);
  await page.getByRole("button", { name: "Undo what's different" }).click();
  expect(await look("c")).toEqual([400, "20px", "rgb(255, 0, 0)"]);
});

test("taking a part apart isn't possible, so its copies stay whole", async ({ page }) => {
  await add(page, {
    p: { type: "frame", parent: "page", part: true, fill: "#ff0000", x: 100, y: 100, w: 200, h: 100 },
    l: { type: "text", parent: "p", text: "Hello" },
    c: { type: "instance", parent: "page", of: "p", x: 100, y: 300 },
  });
  await clickAt(page, 280, 180);
  const before = await layers(page);
  await page.keyboard.press("ControlOrMeta+Shift+g");
  expect(await layers(page)).toEqual(before);
});

test("hidden layers can be grouped, lined up and copied like others", async ({ page }) => {
  await add(page, { a: RECT, b: { ...RECT, x: 400, y: 300, hidden: true } });
  const selectBoth = () => page.evaluate(() => window.design.store.select(["a", "b"]));
  await selectBoth();
  await page.getByRole("button", { name: "Align top" }).click();
  expect((await layers(page)).b.y).toBe(100);
  await page.locator("#stage").focus().catch(() => {});
  await selectBoth();
  await page.keyboard.press("ControlOrMeta+g");
  const [group] = await selection(page);
  const all = await layers(page);
  expect(all[group]).toMatchObject({ x: 100, y: 100, w: 500, h: 100 });
  expect(all.b).toMatchObject({ parent: group, x: 300, y: 0 });
});

test("an upload is for the picture that was selected when it started", async ({ page }) => {
  await add(page, { a: { ...RECT, type: "image", image: "/images/one" }, b: { ...RECT, type: "image", image: "/images/two", y: 300 } });
  await clickAt(page, 150, 150);
  let go;
  const wait = new Promise((resolve) => (go = resolve));
  await page.route(/\/images$/, async (route) => {
    await wait;
    await route.continue();
  });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a picture" }).click();
  await (await chooser).setFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PIXEL, "base64") });
  await clickAt(page, 150, 350);
  go();
  await expect.poll(async () => (await layers(page)).a.image).not.toBe("/images/one");
  expect((await layers(page)).b.image).toBe("/images/two");
});
