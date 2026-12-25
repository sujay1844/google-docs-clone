const { test, expect } = require("@playwright/test");
const { editor, newDocument, saved } = require("./helpers");

const PHONE = { width: 375, height: 667 };
test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

const pageWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth);

test.beforeEach(async ({ page }) => {
  await newDocument(page);
});

test("the page fills a phone and the toolbar scrolls", async ({ page }) => {
  expect((await editor(page).boundingBox()).width).toBeGreaterThan(PHONE.width * 0.85);
  expect(await pageWidth(page)).toBe(PHONE.width);

  await editor(page).tap();
  await page.keyboard.type("Hello");
  const list = page.getByRole("button", { name: "Bulleted list" });
  await expect(list).not.toBeInViewport();
  await list.tap();
  await expect(editor(page).locator('li[data-list="bullet"]')).toHaveText("Hello");
});

test("toolbar menus open within the screen", async ({ page }) => {
  await editor(page).tap();
  await page.keyboard.type("Hello");
  await page.locator(".ql-header .ql-picker-label").tap();
  const option = page.locator(".ql-header .ql-picker-item").nth(1);
  await expect(option).toBeInViewport({ ratio: 0.95 });
  await option.tap();
  await expect(editor(page).locator("h1")).toHaveText("Hello");
});

test("the header has room for the title", async ({ page }) => {
  await page.getByLabel("Document title").fill("A plan with quite a long title");
  await editor(page).tap();
  await page.keyboard.type("Hello");
  await saved(page);
  await page.evaluate(() => window.editor.setSelection(0, 5, "user"));
  await page.getByRole("button", { name: "Comment", exact: true }).first().tap();
  await page.locator(".thread textarea").fill("Hi");
  await page.locator(".thread form button").tap();
  await page.getByRole("button", { name: "Close" }).tap();

  const box = (label) => page.getByLabel(label, { exact: true }).boundingBox();
  const title = await box("Document title");
  const comments = await page.locator("#open-comments").boundingBox();
  expect(title.width).toBeGreaterThan(100);
  expect(title.x + title.width).toBeLessThanOrEqual(comments.x);
  expect(await pageWidth(page)).toBe(PHONE.width);
});

test("wide content does not stretch the page", async ({ page }) => {
  const long = "x".repeat(120);
  await editor(page).tap();
  await page.keyboard.type(`# ${long}\n${long}\n\`\`\` ${long}`);
  await expect(editor(page).locator(".ql-code-block")).toHaveText(long);
  expect(await pageWidth(page)).toBe(PHONE.width);
});
