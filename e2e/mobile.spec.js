const { test, expect } = require("@playwright/test");
const { editor, newPath, saved } = require("./helpers");

const PHONE = { width: 375, height: 667 };
test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

const pageWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth);

test.beforeEach(async ({ page }) => {
  await page.goto(newPath());
  await saved(page);
});

test("the page fills a phone and the toolbar scrolls", async ({ page }) => {
  expect((await editor(page).boundingBox()).width).toBeGreaterThan(PHONE.width * 0.85);
  expect(await pageWidth(page)).toBe(PHONE.width);

  await editor(page).tap();
  await page.keyboard.type("Hello");
  const quote = page.getByRole("button", { name: "Quote" });
  await expect(quote).not.toBeInViewport();
  await quote.tap();
  await expect(editor(page).locator("blockquote")).toHaveText("Hello");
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

test("wide content does not stretch the page", async ({ page }) => {
  const long = "x".repeat(120);
  await editor(page).tap();
  await page.keyboard.type(`# ${long}\n${long}\n\`\`\` ${long}`);
  await expect(editor(page).locator(".ql-code-block")).toHaveText(long);
  expect(await pageWidth(page)).toBe(PHONE.width);
});
