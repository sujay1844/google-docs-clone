const { expect, test } = require("@playwright/test");
const { saved } = require("./helpers");
const {
  add, clickAt, doubleClickAt, drag, layers, newDesign, openDesign, setting, toScreen,
} = require("./design_helpers");

const RECT = { type: "rect", parent: "page", fill: "#ff0000", x: 100, y: 100, w: 200, h: 100 };
const TEXT = { type: "text", parent: "page", x: 100, y: 400, w: 500, text: "Hello", size: 32 };

let ann, bob, path;
test.beforeEach(async ({ browser }) => {
  ann = await (await browser.newContext()).newPage();
  path = await newDesign(ann);
  await add(ann, { a: RECT, b: { ...RECT, x: 500 }, t: TEXT });
  await saved(ann);
  bob = await openDesign(browser, path);
  for (const page of [ann, bob]) page.on("pageerror", (error) => expect.soft(error.message).toBe("no errors"));
});
test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

const same = async () => {
  await Promise.all([saved(ann), saved(bob)]);
  await expect.poll(async () => JSON.stringify(await layers(bob), sorted)).toBe(JSON.stringify(await layers(ann), sorted));
};
const sorted = (_key, value) =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort()) : value;

test("everyone sees where others are, what they selected, and drags while they happen", async () => {
  await drag(ann, [150, 150], [150, 450], { hold: true });
  await expect(bob.locator("#overlay .cursor")).toHaveCount(1);
  await expect(bob.locator("#overlay .around.other")).toHaveCount(1);
  const top = () => bob.evaluate(() => window.design.stage.rectOf(document.querySelector("#world [data-id=a]")).top);
  await expect.poll(top).toBeGreaterThan(300);
  expect((await layers(bob)).a.y).toBe(100); // It isn't saved until she lets go
  await ann.mouse.up();
  await expect.poll(async () => (await layers(bob)).a.y).toBeGreaterThan(300);
  expect(await top()).toBeGreaterThan(300);

  // The cursor is at the same place in the design, whatever the zoom.
  await bob.keyboard.press("ControlOrMeta+0");
  const at = await ann.evaluate(() => window.design.stage.toCanvas({ clientX: 700, clientY: 400 }));
  await ann.mouse.move(700, 400);
  const place = await toScreen(bob, at.x, at.y);
  await expect.poll(async () => {
    const { x, y } = await bob.locator("#overlay .cursor").boundingBox();
    return Math.hypot(x - 12 - place.x, y - 16 - place.y);
  }).toBeLessThan(3);
  // The name goes away when she's still for a while.
  await expect(bob.locator("#overlay .cursor")).toHaveCSS("font-size", "0px", { timeout: 6000 });

  await ann.context().close();
  await expect(bob.locator("#overlay .cursor, #overlay .around.other")).toHaveCount(0);
});

test("a drag that someone doesn't finish goes back", async () => {
  await drag(ann, [150, 150], [150, 450], { hold: true });
  const top = () => bob.evaluate(() => window.design.stage.rectOf(document.querySelector("#world [data-id=a]")).top);
  await expect.poll(top).toBeGreaterThan(300);
  await ann.keyboard.press("Escape");
  await expect.poll(top).toBeLessThan(110);
  await ann.mouse.up();
  await drag(ann, [150, 150], [150, 450], { hold: true });
  await expect.poll(top).toBeGreaterThan(300);
  await ann.context().close();
  await expect.poll(top).toBeLessThan(110);
});

test("two people change the same layer in different ways", async () => {
  await drag(ann, [150, 150], [300, 500], { hold: true });
  await clickAt(bob, 550, 150);
  await setting(bob, "Fill, as a code").fill("#0000ff");
  await bob.keyboard.press("Enter");
  await bob.evaluate(() => window.design.store.select(["a"]));
  await setting(bob, "Fill, as a code").fill("#00ff00");
  await bob.keyboard.press("Enter");
  await expect.poll(async () => (await layers(ann)).a.fill).toBe("#00ff00");
  await ann.mouse.up();
  await same();
  expect((await layers(ann)).a).toMatchObject({ fill: "#00ff00" });
  expect((await layers(ann)).a.y).toBeGreaterThan(400);
  // Each undoes their own.
  await ann.keyboard.press("ControlOrMeta+z");
  await same();
  expect((await layers(bob)).a).toMatchObject({ fill: "#00ff00", y: 100 });
  await bob.keyboard.press("ControlOrMeta+z");
  await same();
  expect((await layers(ann)).a).toMatchObject({ fill: "#ff0000", y: 100 });
});

test("two people type in the same text", async () => {
  await Promise.all([doubleClickAt(ann, 120, 420), doubleClickAt(bob, 120, 420)]);
  await ann.keyboard.press("Home");
  await bob.keyboard.press("End");
  await Promise.all([ann.keyboard.type("Well, ", { delay: 30 }), bob.keyboard.type(" there everyone", { delay: 20 })]);
  await same();
  expect((await layers(ann)).t.text).toBe("Well, Hello there everyone");
  // Undo takes back only what someone typed themself, and typing goes on where it was.
  await ann.keyboard.press("ControlOrMeta+z");
  await same();
  expect((await layers(ann)).t.text).toBe("Hello there everyone");
  await bob.keyboard.type("!");
  await same();
  expect((await layers(ann)).t.text).toBe("Hello there everyone!");
  await expect(ann.locator("#world .layer.text")).toHaveText("Hello there everyone!");
});

test("a layer is deleted while someone else has it", async () => {
  await drag(ann, [150, 150], [150, 450], { hold: true });
  await clickAt(bob, 550, 150);
  await bob.evaluate(() => window.design.store.select(["a"]));
  await bob.keyboard.press("Delete");
  await expect.poll(async () => (await layers(ann)).a).toBeUndefined();
  await ann.mouse.up();
  await same();
  expect((await layers(ann)).a).toBeUndefined();

  await doubleClickAt(ann, 120, 420);
  await ann.keyboard.type("Typing");
  await saved(ann);
  await bob.evaluate(() => window.design.store.select(["t"]));
  await bob.keyboard.press("Delete");
  await expect(ann.locator("#world [data-typing]")).toHaveCount(0);
  await ann.keyboard.press("x"); // Doesn't end up anywhere
  await same();
  await bob.keyboard.press("ControlOrMeta+z");
  await same();
  expect((await layers(ann)).t.text).toBe("Typing");
});

test("a frame is deleted while someone drags something into it", async () => {
  await add(ann, { f: { type: "frame", parent: "page", fill: "#eeeeee", x: 700, y: 300, w: 400, h: 400 } });
  await expect.poll(async () => Boolean((await layers(bob)).f)).toBe(true);
  await drag(ann, [150, 150], [900, 500], { hold: true });
  await bob.evaluate(() => window.design.store.select(["f"]));
  await bob.keyboard.press("Delete");
  await expect.poll(async () => (await layers(ann)).f).toBeUndefined();
  await ann.mouse.up();
  await same();
  expect((await layers(bob)).a).toMatchObject({ parent: "page" });
  expect((await layers(bob)).a.x).toBeGreaterThan(700);
});

test("typing goes on when someone deletes or moves what's next to the text", async () => {
  await doubleClickAt(ann, 120, 420);
  await ann.keyboard.press("End");
  await bob.evaluate(() => window.design.store.select(["a"]));
  await bob.keyboard.press("Delete");
  await expect.poll(async () => (await layers(ann)).a).toBeUndefined();
  await ann.keyboard.type(" Ann");
  await bob.evaluate(() => window.design.store.select(["b"]));
  await bob.keyboard.press("ControlOrMeta+]");
  await saved(bob);
  await expect.poll(() => ann.evaluate(() => [...document.querySelectorAll("#world [data-id=page] > *")].map(({ dataset }) => dataset.id).join())).toBe("t,b");
  await ann.keyboard.type("!");
  await same();
  expect((await layers(bob)).t.text).toBe("Hello Ann!");
});

test("edits from a lost connection arrive later", async () => {
  await ann.context().setOffline(true);
  await ann.evaluate(() => window.dispatchEvent(new Event("offline")));
  await clickAt(ann, 150, 150);
  await ann.keyboard.press("Shift+ArrowDown");
  await bob.evaluate(() => window.design.store.select(["b"]));
  await bob.keyboard.press("Shift+ArrowDown");
  await saved(bob);
  await ann.context().setOffline(false);
  await same();
  const design = await layers(bob);
  expect([design.a.y, design.b.y]).toEqual([110, 110]);
});

test("many quick changes by both end up the same", async () => {
  const work = (page, seed) =>
    page.evaluate(async (seed) => {
      const { store } = window.design;
      let state = seed;
      const random = (n) => (state = (state * 48271) % 2147483647) % n;
      for (let i = 0; i < 120; i++) {
        const ids = Object.keys(store.design).filter((id) => id !== "page");
        const id = ids[random(ids.length)];
        const kind = random(6);
        if (kind === 0) store.commit({ [`n${seed}-${i}`]: { new: { type: "rect", parent: "page", order: "V", x: random(900), y: random(700), w: 40, h: 40 } } });
        else if (kind === 1 && ids.length > 4) store.commit({ [id]: { del: true } });
        else if (kind === 2) store.undo();
        else if (kind === 3) store.redo();
        else if (id) store.commit({ [id]: { set: { x: random(900), opacity: random(100) / 100 } } });
        if (random(3) === 0) await new Promise((resolve) => setTimeout(resolve, random(30)));
      }
    }, seed);
  await Promise.all([work(ann, 11), work(bob, 23)]);
  await same();
  await bob.reload();
  await same();
});

test("a comment can be about a place where there's nothing", async () => {
  await ann.getByRole("button", { name: "Comment", exact: true }).click();
  await ann.mouse.click(...Object.values(await ann.locator("#stage").evaluate((stage) => {
    const { left, bottom } = stage.getBoundingClientRect();
    return { x: left + 12, y: bottom - 12 };
  })));
  await ann.locator("#comment-popover textarea").fill("More room here?");
  await ann.locator("#comment-popover").getByRole("button", { name: "Comment" }).click();
  await expect(bob.locator("#overlay .pin")).toHaveCount(1);
  await expect(ann.locator("#comment-popover")).toContainText("More room here?");
});

test("comments stay with what they're about", async () => {
  await ann.keyboard.press("c");
  await clickAt(ann, 200, 150);
  await ann.locator("#comment-popover textarea").fill("Is this red enough?");
  await ann.locator("#comment-popover").getByRole("button", { name: "Comment" }).click();
  const pin = bob.locator("#overlay .pin");
  await expect(pin).toHaveCount(1);
  const place = async () => {
    const { x, y, height } = await pin.boundingBox();
    return bob.evaluate((at) => window.design.stage.toCanvas(at), { clientX: x, clientY: y + height });
  };
  expect((await place()).x).toBeCloseTo(200, -1);
  await ann.keyboard.press("Escape");
  await drag(ann, [120, 180], [420, 480]);
  await expect.poll(async () => (await place()).x).toBeGreaterThan(450);
  await pin.click();
  const card = bob.locator("#comment-popover");
  await expect(card).toContainText("Is this red enough?");
  await card.getByRole("textbox").fill("More than enough");
  await card.getByRole("button", { name: "Reply" }).click();
  await ann.locator("#overlay .pin").click();
  await expect(ann.locator("#comment-popover")).toContainText("More than enough");
  await ann.locator("#comment-popover").getByRole("button", { name: "Resolve" }).click();
  await expect(pin).toHaveCount(0);
});
