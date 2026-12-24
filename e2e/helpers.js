const { expect } = require("@playwright/test");
const { randomUUID } = require("crypto");

const newPath = () => `/document/e2e-${randomUUID()}`;
const editor = (page) => page.locator(".ql-editor");
const saved = (page) => expect(page.locator("#status")).toHaveText("Saved");
const contents = (page) => page.evaluate(() => window.editor.getContents().ops);

const toStart = async (page) => {
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("ControlOrMeta+ArrowUp");
};

const typeAtStart = async (page, text) => {
  await toStart(page);
  await page.keyboard.type(text);
};

// Each person gets their own browser context, so their own cookies.
const open = async (browser, path) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(path);
  await saved(page);
  return page;
};

// Makes a document that says `text`, without leaving anyone in it.
const createDocument = async (browser, text) => {
  const path = newPath();
  const page = await open(browser, path);
  await typeAtStart(page, text);
  await saved(page);
  await page.context().close();
  return path;
};

const paste = (page, html) =>
  editor(page).evaluate((el, html) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", html);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, html);

module.exports = { contents, createDocument, editor, newPath, open, paste, saved, toStart, typeAtStart };
