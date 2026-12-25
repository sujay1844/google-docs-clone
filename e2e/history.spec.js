const { test, expect } = require("@playwright/test");
const { contents, editor, newDocument, open, saved, toStart, typeAtStart } = require("./helpers");

const openAs = async (browser, name, path) => {
  const context = await browser.newContext();
  await context.addInitScript((name) => localStorage.setItem("name", name), name);
  const page = await context.newPage();
  if (path) {
    await page.goto(path);
    await saved(page);
  }
  return page;
};
const play = (page) => page.getByRole("button", { name: "Play" }).click();
const slider = (page) => page.getByLabel("Point in time");
const moveTo = (page, position) =>
  slider(page).evaluate((input, position) => {
    input.value = position;
    input.dispatchEvent(new Event("input"));
  }, position);
// The latest version with this heading.
const rewindTo = async (page, heading) => {
  await expect(slider(page)).toHaveAttribute("max", /[1-9]/);
  let position = Number(await slider(page).getAttribute("max"));
  while ((await editor(page).locator("h1").allTextContents()).join() !== heading)
    await moveTo(page, --position);
};

let ann;
let bob;
let path;
test.beforeEach(async ({ browser }) => {
  ann = await openAs(browser, "Ann");
  path = await newDocument(ann);
  await typeAtStart(ann, "# Plan\nWrite it **down**");
  await saved(ann);
  bob = await openAs(browser, "Bob", path);
  await typeAtStart(bob, "Our ");
  await saved(bob);
});

test("the history plays from the first letter to the latest version", async () => {
  await ann.getByRole("link", { name: "Version history" }).click();
  await expect(editor(ann).locator("h1")).toHaveText("Our Plan");
  await expect(ann.locator("#sessions li")).toHaveCount(1);
  await expect(ann.locator("#sessions li")).toContainText(/Ann\s*Bob/);
  await expect(ann.locator("#moment")).toContainText("Bob");

  await ann.getByLabel("Show who wrote what").check();
  await expect(editor(ann).locator('h1 [data-author="1"]')).toHaveText("Our ");
  await expect(editor(ann).locator('h1 [data-author="0"]')).toHaveText("Plan");

  await moveTo(ann, 0);
  await expect(editor(ann)).toHaveText("");
  await expect(ann.locator("#moment")).toHaveText("The beginning");

  // Playing step by step must end where jumping there directly does.
  await play(ann);
  await expect(ann.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(editor(ann).locator("h1")).toHaveText("Our Plan");
  await expect(ann.getByRole("button", { name: "Play" })).toBeVisible();
  const played = await editor(ann).innerHTML();
  await ann.reload();
  await expect(editor(ann).locator("h1")).toHaveText("Our Plan");
  expect(await editor(ann).innerHTML()).toBe(played);
});

test("a document without edits says so instead of showing an empty timeline", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await newDocument(page);
  await page.getByRole("link", { name: "Version history" }).click();
  await expect(page.getByText("Nothing has changed yet")).toBeVisible();
  for (const name of ["Play", "Restore this version"]) await expect(page.getByRole("button", { name })).toBeHidden();
});

test("restoring a version changes the document for everyone", async ({ browser }) => {
  await editor(bob).focus();
  await bob.keyboard.press("ControlOrMeta+a");
  await bob.keyboard.press("Backspace");
  await saved(bob);
  await expect(editor(ann)).toHaveText("");

  const page = await openAs(browser, "Cleo", path);
  await page.getByRole("link", { name: "Version history" }).click();
  await expect(page.getByRole("button", { name: "Restore this version" })).toBeHidden();
  await expect(page.getByText("This is the latest version.")).toBeVisible();
  await rewindTo(page, "Our Plan");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(page.getByText("Went back to an older version.")).toBeVisible();

  for (const person of [page, ann, bob]) {
    await expect(editor(person).locator("h1")).toHaveText("Our Plan");
    await expect(editor(person).locator("strong")).toHaveText("down");
  }
  await toStart(ann);
  await ann.keyboard.type("Back: ");
  await saved(ann);
  for (const person of [page, bob]) await expect(editor(person).locator("h1")).toHaveText("Back: Our Plan");
  expect(await contents(bob)).toEqual(await contents(await open(browser, path)));

  await page.getByRole("link", { name: "Version history" }).click();
  await expect(page.locator("#sessions")).toContainText("Cleo");
});

test("text that was deleted by mistake is one click away", async () => {
  await editor(ann).focus();
  await ann.keyboard.press("ControlOrMeta+a");
  await ann.keyboard.type("oops");
  await saved(ann);
  await ann.getByRole("link", { name: "Version history" }).click();
  await expect(ann.locator("#sessions li")).toContainText(["Deleted a lot of text", "Bob"]);
  await ann.locator("#sessions li button").last().click();
  await expect(editor(ann).locator("h1")).toHaveText("Our Plan");
  await ann.getByRole("button", { name: "Restore this version" }).click();
  await expect(editor(bob).locator("h1")).toHaveText("Our Plan");
});

test("comments keep their place when a version is restored", async () => {
  await ann.evaluate(() => window.editor.setSelection(4, 4, "user"));
  await ann.getByRole("button", { name: "Comment", exact: true }).first().click();
  await ann.locator(".thread textarea").fill("Good name");
  await ann.locator(".thread form button").click();
  await expect(bob.locator("#open-comments")).toContainText("Comments (1)");
  await typeAtStart(bob, "Brilliant. ");
  await saved(bob);

  await bob.getByRole("link", { name: "Version history" }).click();
  await rewindTo(bob, "Our Plan");
  await bob.getByRole("button", { name: "Restore this version" }).click();
  await expect(editor(ann).locator("h1")).toHaveText("Our Plan");
  await saved(bob);
  const highlighted = (page) =>
    page.evaluate(() => [...CSS.highlights.get("comment"), ...CSS.highlights.get("active-comment")].join());
  await expect.poll(() => highlighted(ann)).toBe("Plan");
  await expect.poll(() => highlighted(bob)).toBe("Plan");
});
