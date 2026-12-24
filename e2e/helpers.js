const { expect } = require("@playwright/test");

const editor = (page) => page.locator(".ql-editor");
const saved = (page) => expect(page.locator("#status")).toHaveText("Saved");

const newDocument = async (page) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  await saved(page);
  return new URL(page.url()).pathname;
};

// The address of an empty document that nobody has open.
const newPath = async (browser) => {
  const page = await (await browser.newContext()).newPage();
  const path = await newDocument(page);
  await page.context().close();
  return path;
};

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
  const page = await (await browser.newContext()).newPage();
  const path = await newDocument(page);
  await typeAtStart(page, text);
  await saved(page);
  await page.context().close();
  return path;
};

const logIn = async (page, name, email) => {
  if (page.url() === "about:blank") await page.goto("/");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/(document\/.+)?$/);
};

const paste = (page, html) =>
  editor(page).evaluate((el, html) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", html);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, html);

module.exports = { contents, createDocument, editor, logIn, newDocument, newPath, open, paste, saved, toStart, typeAtStart };
