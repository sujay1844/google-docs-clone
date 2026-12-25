const { expect, test } = require("@playwright/test");
const { randomUUID } = require("crypto");
const { logIn, saved } = require("./helpers");
const { add, clickAt, doubleClickAt, drag, layers, newDesign, openDesign, selection } = require("./design_helpers");

let ann, path;
test.beforeEach(async ({ browser }) => {
  ann = await (await browser.newContext()).newPage();
  await logIn(ann, "Ann", `${randomUUID()}@example.com`);
  path = await newDesign(ann);
  await add(ann, { a: { type: "rect", parent: "page", fill: "#ff0000", x: 100, y: 100, w: 300, h: 200 } });
  await saved(ann);
});

const setLink = async (role) => {
  await ann.getByRole("button", { name: "Share", exact: true }).first().click();
  await ann.getByLabel("Anyone with the link").selectOption(role);
  await ann.getByRole("button", { name: "Done" }).click();
};

test("viewers see everything live, but can't change it", async ({ browser }) => {
  await setLink("Can view");
  const guest = await openDesign(browser, path);
  await expect(guest.getByText("View only")).toBeVisible();
  for (const name of ["Frame", "Text", "Rectangle", "Comment", "Picture", "Insert", "Publish", "Add page"])
    await expect(guest.getByRole("button", { name, exact: true })).toBeHidden();
  await expect(guest.locator("#settings")).toBeHidden();

  // Dragging moves the canvas, not what's on it. Keys do nothing either.
  const before = await layers(guest);
  await drag(guest, [200, 200], [500, 300]);
  await clickAt(guest, 200, 200);
  for (const key of ["Delete", "r", "ControlOrMeta+a", "ControlOrMeta+d", "ControlOrMeta+v", "ArrowLeft"]) await guest.keyboard.press(key);
  expect(await layers(guest)).toEqual(before);

  await drag(ann, [200, 200], [200, 500], { hold: true });
  const top = () => guest.evaluate(() => window.design.stage.rectOf(document.querySelector("#world [data-id=a]")).top);
  await expect.poll(top).toBeGreaterThan(300);
  await ann.mouse.up();
  await expect.poll(async () => (await layers(guest)).a.y).toBeGreaterThan(300);
});

test("access can change while someone has the design open", async ({ browser }) => {
  await setLink("Can edit");
  const guest = await openDesign(browser, path);
  await clickAt(guest, 200, 200);
  expect(await selection(guest)).toEqual(["a"]);
  await expect(guest.getByRole("button", { name: "Publish", exact: true })).toBeHidden(); // Only the owner

  await setLink("Can comment");
  await expect(guest.getByText("Can comment")).toBeVisible();
  await expect(guest.getByRole("button", { name: "Rectangle" })).toBeHidden();
  await guest.getByRole("button", { name: "Comment", exact: true }).click();
  await clickAt(guest, 200, 200);
  await guest.locator("#comment-popover textarea").fill("Nice");
  await guest.locator("#comment-popover").getByRole("button", { name: "Comment" }).click();
  await expect(ann.locator("#overlay .pin")).toHaveCount(1);

  await setLink("Can edit");
  await expect(guest.getByRole("button", { name: "Rectangle" })).toBeVisible();
  await setLink("");
  await expect(guest.locator("#no-access")).toBeVisible();
  await expect(guest.locator("#world [data-id]")).toHaveCount(0);
});

test("typing and dragging stop when someone may no longer edit", async ({ browser }) => {
  await add(ann, { t: { type: "text", parent: "page", x: 100, y: 400, w: 500, text: "Hello", size: 32 } });
  await saved(ann);
  await setLink("Can edit");
  const [typing, dragging] = [await openDesign(browser, path), await openDesign(browser, path)];
  await doubleClickAt(typing, 120, 420);
  await typing.keyboard.press("End");
  await drag(dragging, [200, 200], [500, 300], { hold: true });
  await setLink("Can view");
  await expect(typing.getByText("View only")).toBeVisible();
  await typing.keyboard.type("Lost");
  await expect(typing.locator("#world .layer.text")).toHaveText("Hello");
  await expect(dragging.getByText("View only")).toBeVisible();
  await dragging.mouse.up();
  expect((await layers(dragging)).a).toMatchObject({ x: 100, y: 100 });
  await expect(dragging.locator("#save-error")).toBeHidden();
});

test("a published website is public while its design stays private", async ({ browser }) => {
  await ann.getByRole("button", { name: "Publish", exact: true }).click();
  await ann.locator("#publish-now").click();
  await expect(ann.locator("#site-link")).toBeVisible();
  const address = await ann.locator("#site-link").getAttribute("href");
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(address);
  await expect(stranger.locator(".layer.rect")).toBeVisible();
  await stranger.goto(path);
  await expect(stranger.getByRole("heading", { name: "You can't open this document" })).toBeVisible();
});
