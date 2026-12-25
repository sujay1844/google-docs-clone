const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");
const { readFile } = require("fs/promises");
const { editor, logIn, newDocument, open, saved, typeAtStart } = require("./helpers");

const documents = (page) => page.locator("#documents li");
const search = (page, text) => page.getByLabel("Search documents").fill(text);
const act = async (page, title, action) => {
  await page.getByLabel(`Actions for ${title}`).click();
  await page.getByRole("button", { name: action }).click();
};
const titled = async (page, title, text) => {
  const path = await newDocument(page);
  await typeAtStart(page, text);
  await page.getByLabel("Document title").fill(title);
  await page.getByLabel("Document title").press("Enter");
  await saved(page);
  await expect(page).toHaveTitle(new RegExp(title));
  await page.waitForTimeout(400); // Titles are sent after a pause in typing
  return path;
};

let page;
test.beforeEach(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await logIn(page, "Ann", `${randomUUID()}@example.com`);
});

test("searching finds documents while typing", async () => {
  await titled(page, "Trip", "We leave on Friday");
  await titled(page, "Recipe", "Bread with <b>salt</b>");
  await page.goto("/");
  await expect(documents(page)).toContainText(["Recipe", "Trip"]);

  await search(page, "friday");
  await expect(documents(page)).toHaveCount(1);
  await expect(documents(page).locator("mark")).toHaveText("Friday");
  await expect(page).toHaveURL(/\?q=friday$/);
  await search(page, "<b>SALT");
  await expect(documents(page)).toContainText(["Bread with <b>salt</b>"]);
  await search(page, "nowhere");
  await expect(page.getByText("Nothing matches “nowhere”.")).toBeVisible();
  await search(page, "");
  await expect(documents(page)).toHaveCount(2);

  await search(page, "trip");
  await expect(documents(page)).toHaveCount(1);
  await page.getByRole("link", { name: "Trip" }).click();
  await expect(editor(page)).toHaveText("We leave on Friday");
});

test("templates and Markdown files make new documents", async () => {
  await page.getByRole("button", { name: "To-do list" }).click();
  await saved(page);
  await expect(editor(page).locator("li[data-list=unchecked]").first()).toHaveText("Review Karthik's PR before he asks again");

  await page.goto("/");
  const file = { name: "Notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Hello\n\n- **one**\n- two\n") };
  await page.getByLabel("Import Markdown").setInputFiles(file);
  await saved(page);
  await expect(page.getByLabel("Document title")).toHaveValue("Notes");
  await expect(editor(page).locator("h1")).toHaveText("Hello");
  await expect(editor(page).locator("strong")).toHaveText("one");

  await page.goto("/");
  await page.getByLabel("Import Markdown").setInputFiles({ ...file, buffer: Buffer.from([0, 255, 254]) });
  await expect(page.getByRole("alert")).toContainText("couldn't be imported");
});

test("documents can be downloaded and copied", async () => {
  await page.getByRole("button", { name: "Project plan" }).click();
  await saved(page);
  const path = new URL(page.url()).pathname;
  for (const [format, start] of [["Word", "PK"], ["Markdown", "# Project plan"]]) {
    await page.getByLabel("Document menu").click();
    const downloading = page.waitForEvent("download");
    await page.getByRole("link", { name: `Download as ${format}` }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^Project plan\.(docx|md|html)$/);
    expect((await readFile(await download.path(), "utf8")).startsWith(start)).toBe(true);
  }

  await page.getByLabel("Document menu").click();
  await page.getByRole("button", { name: "Make a copy" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue("Copy of Project plan");
  await saved(page);
  expect(new URL(page.url()).pathname).not.toBe(path);
  await typeAtStart(page, "Changed ");
  await saved(page);
  await page.goto(path);
  await saved(page);
  await expect(editor(page).locator("h1")).toHaveText("Project plan");
});

test("only the document itself is printed", async () => {
  await page.getByRole("button", { name: "Project plan" }).click();
  await saved(page);
  await page.emulateMedia({ media: "print" });
  await expect(editor(page)).toBeVisible();
  for (const other of ["#toolbar", "#title", "#outline", "#page [data-word-count]", "#comments"])
    await expect(page.locator(other)).toBeHidden();
});

test("documents in the trash are closed for everyone until they're restored", async ({ browser }) => {
  const path = await titled(page, "Plan", "Secret");
  await page.getByRole("button", { name: "Share" }).click();
  await page.locator("#link-role").selectOption("editor");
  await page.keyboard.press("Escape");
  const bob = await open(browser, path);

  await page.goto("/");
  await act(page, "Plan", "Move to trash");
  await expect(documents(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await act(page, "Plan", "Move to trash");
  await expect(documents(page)).toHaveCount(0);
  await expect(bob.getByText("You no longer have access")).toBeVisible();
  await expect(editor(bob)).toHaveText("");

  await page.getByRole("link", { name: "Trash" }).click();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(documents(page)).toContainText(["Plan"]);
  await bob.reload();
  await expect(editor(bob)).toHaveText("Secret");

  await page.goto(path);
  await page.getByLabel("Document menu").click();
  await page.getByRole("button", { name: "Move to trash" }).click();
  await page.getByRole("link", { name: "Trash" }).click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await act(page, "Plan", "Delete forever");
  await expect(documents(page)).toHaveCount(1);
  page.once("dialog", (dialog) => dialog.accept());
  await page.keyboard.press("Escape");
  await act(page, "Plan", "Delete forever");
  await expect(page.getByText("The trash is empty.")).toBeVisible();
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "You can't open this document" })).toBeVisible();
});

test("other people's documents can be taken off the list", async ({ browser }) => {
  const other = await (await browser.newContext()).newPage();
  const path = await titled(other, "Theirs", "Hello");
  await page.goto(path);
  await saved(page);
  await page.goto("/");
  await act(page, "Theirs", "Remove from this list");
  await expect(documents(page)).toHaveCount(0);
  await page.goto(path);
  await saved(page);
  await page.goto("/");
  await expect(documents(page)).toHaveCount(1);
  await page.getByRole("link", { name: "Owned by me" }).click();
  await expect(documents(page)).toHaveCount(0);

  await other.goto("/");
  await act(other, "Theirs", "Remove from this list");
  await expect(documents(other)).toHaveCount(0);
});
