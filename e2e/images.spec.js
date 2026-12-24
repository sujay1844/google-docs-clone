const { test, expect } = require("@playwright/test");
const { contents, createDocument, editor, open, paste, saved, toStart, typeAtStart } = require("./helpers");

const pictures = (page) => editor(page).locator("img");
const isShown = (page) => expect.poll(() => pictures(page).first().evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

// A picture made in the page, as a file on the clipboard or dropped on the text.
const give = (page, how, { width = 60, height = 40, type = "image/png" } = {}) =>
  editor(page).evaluate(
    async (el, { how, width, height, type }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const context = canvas.getContext("2d");
      context.fillStyle = "teal";
      context.fillRect(0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type));
      const data = new DataTransfer();
      data.items.add(new File([blob], "picture", { type }));
      const { left, top } = el.firstElementChild.getBoundingClientRect();
      const options = { bubbles: true, cancelable: true, clientX: left + 1, clientY: top + 5 };
      el.dispatchEvent(
        how === "paste"
          ? new ClipboardEvent("paste", { ...options, clipboardData: data })
          : new DragEvent("drop", { ...options, dataTransfer: data }),
      );
    },
    { how, width, height, type },
  );

let path;
let page;
test.beforeEach(async ({ browser }) => {
  path = await createDocument(browser, "Some text");
  page = await open(browser, path);
});

test("pasted and dropped pictures show up for everyone", async ({ browser }) => {
  const peer = await open(browser, path);
  await toStart(page);
  await give(page, "paste");
  await expect(pictures(peer)).toHaveCount(1);
  await isShown(peer);
  await give(page, "drop", { type: "image/jpeg" });
  await expect(pictures(peer)).toHaveCount(2);
  await saved(page);
  expect(await contents(peer)).toEqual(await contents(page));
  await expect(page.locator("#image-message")).toBeHidden();
});

test("a picture lands in the right place when people type during its upload", async ({ browser }) => {
  const peer = await open(browser, path);
  let finish;
  await page.route("**/images", async (route) => {
    await new Promise((resolve) => (finish = resolve));
    await route.continue();
  });
  await page.evaluate(() => window.editor.setSelection(4, 1, "user"));
  await give(page, "paste");
  await expect.poll(() => finish).toBeTruthy();
  await expect(page.getByText("Uploading picture…")).toBeVisible();
  await typeAtStart(peer, "Here is ");
  await expect(editor(page)).toHaveText("Here is Some text");
  finish();
  await expect(pictures(peer)).toHaveCount(1);
  const [before, , after] = await contents(peer);
  expect([before.insert, after.insert]).toEqual(["Here is Some", "text\n"]);
});

test("large pictures are made smaller, and other files are refused", async () => {
  await toStart(page);
  const [request] = await Promise.all([
    page.waitForRequest("**/images"),
    give(page, "paste", { width: 5000, height: 2500, type: "image/jpeg" }),
  ]);
  expect((await request.response()).status()).toBe(200);
  await expect.poll(() => pictures(page).first().evaluate((img) => img.naturalWidth)).toBe(2000);

  await page.route("**/images", (route) => route.fulfill({ status: 422, json: { error: "This document has no room for more pictures" } }));
  await give(page, "paste");
  await expect(page.getByText("This document has no room for more pictures")).toBeVisible();
  await page.context().setOffline(true);
  await page.unroute("**/images");
  await give(page, "paste");
  await expect(page.getByText("Adding a picture needs a connection")).toBeVisible();
  await expect(pictures(page)).toHaveCount(1);
});

test("pictures can be resized and described", async ({ browser }) => {
  const peer = await open(browser, path);
  await toStart(page);
  await give(page, "paste", { width: 800, height: 400 });
  await expect(pictures(peer)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Small" })).toBeHidden();
  await pictures(page).click();
  await page.getByRole("button", { name: "Small" }).click();
  await expect(pictures(peer)).toHaveAttribute("width", "200");
  await expect(page.getByRole("button", { name: "Small" })).toHaveAttribute("aria-pressed", "true");
  page.once("dialog", (dialog) => dialog.accept("A teal box"));
  await page.getByRole("button", { name: "Description" }).click();
  await expect(peer.getByRole("img", { name: "A teal box" })).toBeVisible();
  await page.getByRole("button", { name: "Full size" }).click();
  await expect(pictures(peer)).not.toHaveAttribute("width");
  await saved(page);

  await page.evaluate(() => window.editor.history.cutoff()); // Quick edits are undone together
  await page.keyboard.press("Backspace");
  await expect(pictures(peer)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(peer.getByRole("img", { name: "A teal box" })).toBeVisible();
  expect(await contents(peer)).toEqual(await contents(page));
});

test("a long description can end with an emoji", async ({ browser }) => {
  await toStart(page);
  await give(page, "paste");
  await pictures(page).click();
  page.once("dialog", (dialog) => dialog.accept("a".repeat(199) + "😀"));
  await page.getByRole("button", { name: "Description" }).click();
  await saved(page);
  await expect(pictures(await open(browser, path))).toHaveAttribute("alt", `${"a".repeat(199)}\ufffd`);
});

test("a picture that can't be added any more doesn't vanish silently", async () => {
  await toStart(page);
  await page.route("**/images", async (route) => {
    await page.evaluate(() => window.editor.disable());
    await route.continue();
  });
  await give(page, "paste");
  await expect(page.getByText("You can't edit this document any more")).toBeVisible();
});

test("pictures stay visible offline", async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await saved(page);
  await toStart(page);
  await give(page, "paste");
  await isShown(page);
  await saved(page);
  await page.reload();
  await isShown(page);
  await page.context().setOffline(true);
  await page.reload();
  await isShown(page);
});

test("pictures that were copied from a page don't bring their data along", async () => {
  await toStart(page);
  await paste(page, `<p>a <img src="data:image/png;base64,iVBORw0KGgo="> b</p>`);
  await expect(editor(page)).toContainText("a");
  await saved(page);
  await expect(pictures(page)).toHaveCount(0);
});
