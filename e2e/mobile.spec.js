const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");

const PHONE = { width: 375, height: 667 };
test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

const editor = (page) => page.locator(".ql-editor");
const preview = (page) => page.locator("#preview");
const show = (page, pane) => page.locator("#panes label", { hasText: pane }).tap();
const top = (locator) => locator.evaluate((el) => el.getBoundingClientRect().top);

test.beforeEach(async ({ page }) => {
  await page.goto(`/document/e2e-${randomUUID()}`);
  await expect(page.locator("#people li")).toBeVisible();
});

test("phones show one full-width pane at a time", async ({ page }) => {
  await expect(editor(page)).toBeVisible();
  await expect(preview(page)).toBeHidden();
  expect((await editor(page).boundingBox()).width).toBeGreaterThan(PHONE.width * 0.85);

  await show(page, "Preview");
  await expect(editor(page)).toBeHidden();
  await expect(preview(page)).toBeVisible();
  expect((await preview(page).boundingBox()).width).toBeGreaterThan(PHONE.width * 0.85);

  await show(page, "Edit");
  await expect(editor(page)).toBeVisible();
  await expect(preview(page)).toBeHidden();
});

test("wider screens show both panes and no switch", async ({ page }) => {
  await show(page, "Preview");
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator("#panes")).toBeHidden();
  await expect(editor(page)).toBeVisible();
  await expect(preview(page)).toBeVisible();

  const contentWidth = (selector) =>
    preview(page).locator(selector).first().evaluate((el) => el.getBoundingClientRect().width);
  expect(await contentWidth("table")).toBe(await contentWidth("p"));
});

test("the switch works from the keyboard", async ({ page }) => {
  await page.getByRole("radio", { name: "Edit" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Preview" })).toBeChecked();
  await expect(preview(page)).toBeVisible();
});

test("switching keeps your place in the document", async ({ page }) => {
  const heading = editor(page).getByText("# Formatting", { exact: true });
  await heading.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(100);
  const before = await top(heading);

  await show(page, "Preview");
  await expect(preview(page).getByRole("heading", { name: "Formatting" })).toBeInViewport();
  await show(page, "Edit");
  await expect.poll(async () => Math.abs((await top(heading)) - before)).toBeLessThan(5);
});

test("the end of a document stays in view when switching", async ({ page }) => {
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await page.keyboard.type("\n\nThe very last line");
  await expect(editor(page).getByText("The very last line")).toBeInViewport();

  await show(page, "Preview");
  await expect(preview(page).getByText("The very last line")).toBeInViewport();
});

test("wide content does not stretch the page", async ({ page }) => {
  const long = "x".repeat(120);
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(`# ${long}\n\n${long}\n\n\`\`\`\n${long}\n\`\`\`\n\n| a | b |\n|---|---|\n| ${long} | ${long} |\n`);
  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await pageWidth()).toBe(PHONE.width);

  await show(page, "Preview");
  await expect(preview(page).locator("table")).toBeVisible();
  expect(await pageWidth()).toBe(PHONE.width);
  for (const wide of ["pre", "table"]) {
    const scrolls = await preview(page)
      .locator(wide)
      .evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === "auto");
    expect(scrolls).toBe(true);
  }
});
