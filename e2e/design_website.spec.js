const { expect, test } = require("@playwright/test");
const { randomUUID } = require("crypto");
const { logIn, saved } = require("./helpers");
const {
  add, clickAt, layers, newDesign, ofType, openDesign, row, selection, setting,
} = require("./design_helpers");

const PHONE = { width: 390, height: 800 };

const publish = async (page) => {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Publish as a website" });
  await dialog.getByRole("button", { name: /^Publish/ }).click();
  const link = dialog.getByRole("link");
  await expect(link).toBeVisible();
  await expect(dialog).toContainText("This is the latest version");
  const path = await link.getAttribute("href");
  await dialog.getByRole("button", { name: "Done" }).click();
  return path;
};

// Where every layer is, measured from the top left of the page
const boxes = (page, selector) =>
  page.evaluate((selector) => {
    const root = document.querySelector(selector);
    const from = root.getBoundingClientRect();
    return [...root.querySelectorAll(".layer")].map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const scale = root.offsetWidth / from.width;
      return [left - from.left, top - from.top, width, height].map((value) => Math.round(value * scale));
    });
  }, selector);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => expect.soft(error.message).toBe("no errors"));
  await page.goto("/");
  // Where people can log in, only the owner of a design can publish it.
  if (await page.getByRole("button", { name: "Continue with Google" }).isVisible()) await logIn(page, "Ann", `${randomUUID()}@example.com`);
});

test("a published page looks the way it does in the editor", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newDesign(page, "Website");
  await page.evaluate(() => document.fonts.ready);
  const path = await publish(page);
  const inEditor = await boxes(page, "#world [data-id=page]");
  const visitor = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const failed = [];
  visitor.on("requestfailed", (request) => failed.push(request.url()));
  visitor.on("console", (message) => message.type() === "error" && failed.push(message.text()));
  await visitor.goto(path);
  await visitor.evaluate(() => document.fonts.ready);
  const published = await boxes(visitor, ".page > .layer");
  expect(published.length).toBe(inEditor.length);
  published.forEach((box, i) => box.forEach((value, j) => expect(Math.abs(value - inEditor[i][j]), `layer ${i}`).toBeLessThanOrEqual(2)));
  expect(failed).toEqual([]);
  await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Filter coffee at your desk before standup");

  // Nothing sticks out on a phone, a tablet or a large screen.
  for (const viewport of [PHONE, { width: 820, height: 1000 }, { width: 1800, height: 1000 }]) {
    await visitor.setViewportSize(viewport);
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }
  await visitor.setViewportSize(PHONE);
  const [title, picture] = await visitor.evaluate(() =>
    [document.querySelector("h1"), document.querySelector(".layer.image")].map((element) => element.getBoundingClientRect().toJSON()));
  expect(picture.top).toBeGreaterThan(title.bottom);
  expect(picture.width).toBeGreaterThan(300);
});

test("a page without a layout fits every screen", async ({ page, browser }) => {
  await newDesign(page);
  await add(page, {
    title: { type: "text", parent: "page", x: 100, y: 300, w: 600, text: "Second", size: 48, tag: "h1" },
    box: { type: "rect", parent: "page", x: 100, y: 80, w: 1000, h: 180, fill: "#4f46e5" },
    side: { type: "text", parent: "page", x: 40, y: 20, w: 200, text: "First" },
  });
  const path = await publish(page);
  const visitor = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await visitor.goto(path);
  const at = (text) => visitor.getByText(text).evaluate((element) => element.getBoundingClientRect().toJSON());
  expect((await at("Second")).left).toBeCloseTo(100, 0);
  await visitor.setViewportSize({ width: 1600, height: 900 });
  expect((await at("Second")).left).toBeCloseTo(260, 0); // In the middle
  await visitor.setViewportSize(PHONE);
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  expect((await at("First")).bottom).toBeLessThan((await at("Second")).top);
  expect((await at("Second")).height).toBeGreaterThan(20);
});

test("links go to other pages, in the preview and on the website", async ({ page, browser }) => {
  await newDesign(page);
  await add(page, { go: { type: "text", parent: "page", x: 100, y: 100, w: 300, text: "About us", size: 32 } });
  await page.getByRole("button", { name: "Add page" }).click();
  const [about] = await selection(page);
  await page.keyboard.type("About");
  await page.keyboard.press("Enter");
  await add(page, { us: { type: "text", parent: about, x: 100, y: 100, w: 300, text: "This is us" } });
  await page.evaluate(() => window.design.store.select(["go"]));
  await setting(page, "Goes to").selectOption("Page: About");
  expect((await layers(page)).go.link).toBe(`page:${about}`);

  await page.evaluate(() => window.design.store.select(["page"]));
  await page.getByRole("button", { name: "Preview" }).click();
  const preview = page.getByRole("dialog", { name: "Preview" });
  await preview.getByText("About us").click();
  await expect(preview.getByText("This is us")).toBeVisible();
  await preview.getByRole("button", { name: "Phone" }).click();
  await expect.poll(() => page.locator("#preview-page").evaluate((element) => element.offsetWidth)).toBe(390);
  await preview.getByRole("button", { name: "Close" }).click();

  const path = await publish(page);
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(path);
  await visitor.getByRole("link", { name: "About us" }).click();
  await expect(visitor).toHaveURL(new RegExp(`${path}/about$`));
  await expect(visitor.getByText("This is us")).toBeVisible();

  // What changes later isn't public until it's published again.
  await page.evaluate(() => window.design.store.commit({ us: { set: { color: "#ff0000" }, text: [{ insert: "Hi! " }] } }));
  await saved(page);
  await visitor.reload();
  await expect(visitor.getByText("Hi!")).toHaveCount(0);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator("#site-state")).toContainText("You changed the design since then");
  await expect(page.locator("#site-pages")).toHaveText("Pages: Home, About");
  await page.getByRole("button", { name: "Publish changes" }).click();
  await expect(page.locator("#site-state")).toContainText("latest version");
  await visitor.reload();
  await expect(visitor.getByText("Hi! This is us")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Take offline" }).click();
  await expect(page.locator("#site-link")).toBeHidden();
  await visitor.reload();
  await expect(visitor.getByText("This is us")).toHaveCount(0);
});

test("a link to a website is completed and checked", async ({ page }) => {
  await newDesign(page);
  await add(page, { go: { type: "text", parent: "page", x: 100, y: 100, w: 300, text: "Elsewhere" } });
  await page.evaluate(() => window.design.store.select(["go"]));
  await setting(page, "Goes to").selectOption("Website or email");
  const address = page.locator("#settings").getByPlaceholder("example.com");
  await expect(address).toBeFocused();
  await address.fill("example.org/shop");
  await page.keyboard.press("Enter");
  expect((await layers(page)).go.link).toBe("https://example.org/shop");
  await address.fill("me@example.org");
  await page.keyboard.press("Enter");
  expect((await layers(page)).go.link).toBe("mailto:me@example.org");
  await address.fill("javascript:alert(1)");
  await page.keyboard.press("Enter");
  expect((await layers(page)).go.link).toBe("mailto:me@example.org");
  await setting(page, "Goes to").selectOption("Nothing");
  expect((await layers(page)).go.link).toBeUndefined();
});

test("the home page shows designs, and the history goes back in time", async ({ page }) => {
  const path = await newDesign(page);
  await add(page, { a: { type: "rect", parent: "page", fill: "#ff0000", x: 100, y: 100, w: 200, h: 100, name: "Red" } });
  await page.locator("#title").fill("My poster");
  await page.locator("#title").press("Enter");
  await clickAt(page, 150, 150);
  await setting(page, "Fill, as a code").fill("#0000ff");
  await page.keyboard.press("Enter");
  await saved(page);

  await page.goto(`${path}/history`);
  await expect(page.locator("#moment")).not.toBeEmpty();
  const color = () => page.locator("#world [data-id=a]").evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect.poll(color).toBe("rgb(0, 0, 255)");
  await page.locator("#position").fill("1");
  await expect.poll(color).toBe("rgb(255, 0, 0)");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await saved(page);
  expect((await layers(page)).a.fill).toBe("#ff0000");

  await page.goto("/");
  const card = page.locator("#documents li").filter({ hasText: "My poster" });
  await expect(card.locator(".design-thumbnail .rect")).toBeVisible();
  await card.getByLabel(/^Actions/).click();
  await card.getByRole("button", { name: "Make a copy" }).click();
  await saved(page);
  expect(await ofType(page, "rect")).toHaveLength(1);
  expect(new URL(page.url()).pathname).not.toBe(path);
});

test("works with fingers on a phone", async ({ browser, page }) => {
  const path = await newDesign(page);
  await add(page, { a: { type: "rect", parent: "page", fill: "#ff0000", x: 400, y: 200, w: 400, h: 300, name: "Red" } });
  await saved(page);
  const phone = await openDesign(browser, path, { viewport: PHONE, hasTouch: true, isMobile: true, storageState: await page.context().storageState() });
  phone.on("pageerror", (error) => expect.soft(error.message).toBe("no errors"));
  const session = await phone.context().newCDPSession(phone);
  const touch = (type, ...points) => session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (from, to) => {
    await touch("touchStart", from);
    for (let i = 1; i <= 8; i++) await touch("touchMove", from.map((value, j) => value + ((to[j] - value) * i) / 8));
    await touch("touchEnd");
  };
  const middle = () => phone.locator("#world [data-id=a]").evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return [left + width / 2, top + height / 2];
  });

  // One finger scrolls, and what's selected is dragged.
  const before = await middle();
  await swipe(before, [before[0], before[1] + 60]);
  expect((await middle())[1]).toBeCloseTo(before[1] + 60, 0);
  expect((await layers(phone)).a.x).toBe(400);
  await phone.touchscreen.tap(...(await middle()));
  expect(await selection(phone)).toEqual(["a"]);
  const from = await middle();
  await swipe(from, [from[0] + 30, from[1]]);
  expect((await layers(phone)).a.x).toBeGreaterThan(450);

  // Two fingers zoom.
  const zoom = () => phone.evaluate(() => window.design.stage.zoom);
  const old = await zoom();
  await touch("touchStart", [150, 300], [250, 300]);
  for (let i = 1; i <= 5; i++) await touch("touchMove", [150 - i * 10, 300], [250 + i * 10, 300]);
  await touch("touchEnd");
  expect(await zoom()).toBeCloseTo(old * 2, 1);

  // The panels open over the canvas.
  await phone.getByRole("button", { name: "Settings" }).tap();
  await setting(phone, "Fill, as a code").fill("#00ff00");
  await phone.keyboard.press("Enter");
  expect((await layers(phone)).a.fill).toBe("#00ff00");
  await phone.getByRole("button", { name: "Layers" }).tap();
  await expect(row(phone, "Red")).toBeVisible();
  await expect(phone.locator("#settings")).toBeHidden();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  const tools = await phone.locator("#tools").boundingBox();
  expect(tools.x).toBeGreaterThanOrEqual(0);
  expect(tools.x + tools.width).toBeLessThanOrEqual(PHONE.width);
  await phone.getByLabel("Design menu").tap();
  await phone.getByRole("button", { name: "Publish as a website" }).tap();
  await expect(phone.getByRole("dialog", { name: "Publish as a website" })).toBeVisible();
});
