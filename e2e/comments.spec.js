const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");
const { createDocument, editor, logIn, newDocument, open, saved, toStart, typeAtStart } = require("./helpers");

test.use({ viewport: { width: 1440, height: 800 } });

const threads = (page) => page.locator(".thread");
const select = (page, text) =>
  page.evaluate((text) => {
    window.editor.setSelection(window.editor.getText().indexOf(text), text.length, "user");
  }, text);
const highlighted = (page) =>
  page.evaluate(() =>
    ["comment", "active-comment"].flatMap((name) => [...(CSS.highlights.get(name) ?? [])]).map(String).sort().join("|"),
  );

const send = async (page, text) => {
  await page.locator(".thread.active textarea").fill(text);
  await page.locator(".thread.active").locator("form button").click();
  await expect(threads(page).filter({ hasText: text })).toBeVisible();
};
const comment = async (page, about, text) => {
  await select(page, about);
  await page.getByRole("button", { name: "Comment", exact: true }).first().click();
  await send(page, text);
};

test("people can discuss a piece of text", async ({ browser }) => {
  const path = await createDocument(browser, "We launch on Friday morning");
  const ann = await open(browser, path);
  const bob = await open(browser, path);
  await comment(ann, "Friday", "Thursday <b>please</b>");
  await expect(threads(bob)).toContainText("Thursday <b>please</b>");
  await expect.poll(() => highlighted(bob)).toBe("Friday");

  await threads(bob).click();
  await expect(threads(bob).getByRole("button", { name: "Reply" })).toBeVisible();
  await send(bob, "Sure");
  await expect(threads(ann)).toContainText("Sure");

  await threads(ann).getByRole("button", { name: "Resolve" }).click();
  await expect(threads(ann)).toHaveCount(0);
  await expect(threads(bob)).toHaveCount(0);
  await expect.poll(() => highlighted(bob)).toBe("");

  await bob.getByLabel("Show resolved (1)").check();
  await threads(bob).click();
  await threads(bob).getByRole("button", { name: "Reopen" }).click();
  await expect(threads(ann)).toContainText("Sure");
});

test("comments stay with their text while people edit", async ({ browser }) => {
  const path = await createDocument(browser, "We launch on Friday morning");
  const ann = await open(browser, path);
  const bob = await open(browser, path);
  await comment(ann, "Friday", "Hm");
  await comment(bob, "launch", "Really?");

  await Promise.all([typeAtStart(ann, "News: "), typeAtStart(bob, "Hello! ")]);
  await select(bob, "iday");
  await bob.keyboard.press("ArrowLeft");
  await bob.keyboard.type("ee-fr");
  await saved(bob);
  for (const page of [ann, bob, await open(browser, path)])
    await expect.poll(() => highlighted(page)).toBe("Free-friday|launch");

  await select(ann, "Free-friday");
  await ann.keyboard.press("Backspace");
  for (const page of [ann, bob]) {
    const orphan = threads(page).filter({ hasText: "Hm" });
    await expect(orphan.locator("[data-orphaned]")).toBeVisible();
    await expect(orphan.locator("[data-quote]")).toHaveText("Friday");
    await expect.poll(() => highlighted(page)).toBe("launch");
  }
});

test("a comment made while someone else types is about the right text", async ({ browser }) => {
  const path = await createDocument(browser, "one two three");
  const ann = await open(browser, path);
  const bob = await open(browser, path);
  await select(ann, "two");
  await ann.getByRole("button", { name: "Comment", exact: true }).first().click();
  await toStart(bob);
  const typing = bob.keyboard.type("many more words before it ", { delay: 15 });
  await send(ann, "This one");
  await typing;
  for (const page of [ann, bob]) await expect.poll(() => highlighted(page)).toBe("two");
});

test("clicking commented text opens its thread, and the cards don't overlap", async ({ browser }) => {
  const path = await createDocument(browser, "one two three");
  const page = await open(browser, path);
  for (const word of ["three", "one", "two"]) await comment(page, word, `About ${word}`);
  await expect(threads(page)).toContainText([/About one/, /About two/, /About three/]);

  await page.evaluate(() => window.editor.setSelection(5, 0, "user"));
  await expect(page.locator(".thread.active")).toContainText("About two");
  await page.waitForTimeout(300);
  const boxes = await Promise.all((await threads(page).all()).map((thread) => thread.boundingBox()));
  expect(boxes[0].y + boxes[0].height).toBeLessThan(boxes[1].y);
  expect(boxes[1].y + boxes[1].height).toBeLessThan(boxes[2].y);
});

test("commenters can comment but not edit, and only delete their own", async ({ browser }) => {
  const ann = await (await browser.newContext()).newPage();
  await logIn(ann, "Ann", `${randomUUID()}@example.com`);
  const path = await newDocument(ann);
  await typeAtStart(ann, "Draft text");
  await comment(ann, "text", "By Ann");
  await ann.getByRole("button", { name: "Share", exact: true }).click();
  await ann.getByLabel("Anyone with the link").selectOption("Can comment");
  await ann.getByRole("button", { name: "Done" }).click();

  const bob = await (await browser.newContext()).newPage();
  await logIn(bob, "Bob", `${randomUUID()}@example.com`);
  await bob.goto(path);
  await expect(bob.getByText("Can comment", { exact: true })).toBeVisible();
  await expect(editor(bob)).toHaveAttribute("contenteditable", "false");
  await editor(bob).getByText("Draft").dblclick({ position: { x: 5, y: 10 } });
  await bob.getByRole("button", { name: "Comment", exact: true }).first().click();
  await send(bob, "By Bob");

  await expect(threads(ann)).toHaveCount(2);
  await threads(bob).filter({ hasText: "By Ann" }).click();
  await expect(bob.getByRole("button", { name: "Delete" })).toBeHidden();
  await expect(bob.locator(".thread.active").getByRole("button", { name: "Resolve" })).toHaveCount(0);
  await threads(bob).filter({ hasText: "By Bob" }).click();
  await bob.locator(".thread.active").getByRole("button", { name: "Delete" }).click();
  await expect(threads(ann)).toHaveCount(1);
});

test("viewers see comments but can't write any", async ({ browser }) => {
  const ann = await (await browser.newContext()).newPage();
  await logIn(ann, "Ann", `${randomUUID()}@example.com`);
  const path = await newDocument(ann);
  await typeAtStart(ann, "Draft text");
  await comment(ann, "text", "By Ann");
  await ann.getByRole("button", { name: "Share", exact: true }).click();
  await ann.getByLabel("Anyone with the link").selectOption("Can view");
  await ann.getByRole("button", { name: "Done" }).click();

  const guest = await open(browser, path);
  await threads(guest).click();
  await expect(guest.locator(".thread.active")).toContainText("By Ann");
  await expect(guest.locator(".thread textarea")).toBeHidden();
  await select(guest, "Draft");
  await expect(guest.locator("#add-comment")).toBeHidden();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("comments open in a panel", async ({ browser }) => {
    const path = await createDocument(browser, "We launch on Friday morning");
    const phone = { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true };
    const page = await (await browser.newContext(phone)).newPage();
    await page.goto(path);
    await saved(page);
    await comment(page, "Friday", "Thursday?");
    await page.getByRole("button", { name: "Close" }).click();
    await expect(threads(page)).toBeHidden();
    await page.getByRole("button", { name: "Comments (1)" }).click();
    await expect(threads(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  });
});

test("a comment that isn't sent yet can be cancelled, and keeps its text until then", async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type("Hello there");
  await page.evaluate(() => window.editor.setSelection(0, 5, "user"));
  await page.getByRole("button", { name: "Comment", exact: true }).first().click();
  const text = page.getByLabel("Write a comment");
  await text.fill("Not sure");
  await text.press("Escape");
  await expect(text).toBeVisible();
  await expect(text).toHaveValue("Not sure");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".thread")).toHaveCount(0);
});
