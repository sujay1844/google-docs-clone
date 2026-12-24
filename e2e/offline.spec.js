const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");
const { contents, createDocument, editor, logIn, newDocument, open, saved, typeAtStart } = require("./helpers");

const offline = (page) => expect(page.locator("#status")).toContainText("Offline");
const kept = (page) =>
  page.evaluate(async () => {
    const open = indexedDB.open("documents");
    await new Promise((resolve) => (open.onsuccess = resolve));
    const all = open.result.transaction("tabs").objectStore("tabs").getAll();
    await new Promise((resolve) => (all.onsuccess = resolve));
    open.result.close();
    return all.result.map(({ contents, unsent }) => [contents.map(({ insert }) => insert).join(""), Boolean(unsent.pending)]);
  });
const isKept = (page, text) => expect.poll(() => kept(page).then(JSON.stringify)).toContain(text);

// Opens pages in one browser, of which the connection can be cut.
const browserWith = async (browser, path) => {
  const context = await browser.newContext();
  const sockets = new Set();
  let online = true;
  await context.routeWebSocket(/\/socket\/websocket/, (socket) => {
    if (!online) return socket.close({ code: 1001 });
    sockets.add(socket);
    socket.connectToServer();
  });
  return {
    context,
    open: async () => {
      const page = await context.newPage();
      page.on("pageerror", (error) => console.log("page error:", error.message));
      await page.goto(path);
      if (online) await saved(page);
      return page;
    },
    setOnline: async (value) => {
      online = value;
      await context.setOffline(!value);
      if (!value) for (const socket of sockets) await socket.close({ code: 1001 });
      sockets.clear();
    },
  };
};

test("a document can be opened, edited and reloaded without a connection", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const laptop = await browserWith(browser, path);
  let page = await laptop.open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => caches.match(location.pathname).then(Boolean))).toBe(true);

  await laptop.setOnline(false);
  await page.reload();
  await expect(editor(page)).toHaveText("Start");
  await typeAtStart(page, "One ");
  await offline(page);
  await isKept(page, "One Start");
  await page.close();

  const peer = await open(browser, path);
  await typeAtStart(peer, "Peer ");
  await saved(peer);

  page = await laptop.open();
  await expect(editor(page)).toHaveText("One Start");
  await typeAtStart(page, "Two ");
  await isKept(page, "Two One Start");
  await page.reload();
  await expect(editor(page)).toHaveText("Two One Start");

  await laptop.setOnline(true);
  await expect(editor(peer)).toContainText("Two One ", { timeout: 15_000 });
  await saved(page);
  expect(await contents(page)).toEqual(await contents(peer));
  for (const word of ["Peer", "One", "Two", "Start"])
    expect((await editor(peer).innerText()).split(word)).toHaveLength(2);
});

test("edits of several closed tabs all arrive, once", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const laptop = await browserWith(browser, path);
  const tabs = [await laptop.open(), await laptop.open(), await laptop.open()];
  await tabs[0].evaluate(() => navigator.serviceWorker.ready);
  await laptop.setOnline(false);
  for (const [i, tab] of tabs.entries()) {
    await typeAtStart(tab, `tab${i} `);
    await tab.waitForTimeout(50);
    await tab.keyboard.type("more ");
    await isKept(tab, `tab${i} more Start`);
  }
  for (const tab of tabs) await tab.close();

  await laptop.setOnline(true);
  const page = await laptop.open();
  const reader = await open(browser, path);
  await expect(async () => {
    const text = await editor(reader).innerText();
    for (const i of [0, 1, 2]) expect(text.split(`tab${i} more `)).toHaveLength(2);
    expect(await contents(page)).toEqual(await contents(reader));
  }).toPass();
  await expect.poll(async () => (await kept(page)).map(([, unsent]) => unsent)).toEqual([false]);
});

test("an edit that arrived without us knowing isn't made twice", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const context = await browser.newContext();
  let silent = false;
  await context.routeWebSocket(/\/socket\/websocket/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => silent || socket.send(message));
  });
  const page = await context.newPage();
  await page.goto(path);
  await saved(page);
  silent = true;
  await typeAtStart(page, "Once ");
  await isKept(page, "Once Start");
  const reader = await open(browser, path);
  await expect(editor(reader)).toContainText("O");
  await page.close();

  silent = false;
  const next = await context.newPage();
  await next.goto(path);
  await expect(editor(reader)).toHaveText("Once Start");
  await saved(next);
  await expect(editor(next)).toHaveText("Once Start");
});

test("a refused edit isn't tried again after a reload", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const context = await browser.newContext();
  let break_ = true;
  await context.routeWebSocket(/\/socket\/websocket/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => server.send(break_ ? message.replace('"insert"', '"unsupported"') : message));
  });
  const page = await context.newPage();
  await page.goto(path);
  await saved(page);
  await typeAtStart(page, "Bad ");
  await expect(page.locator("#save-error")).toBeVisible();
  break_ = false;
  await page.reload();
  await saved(page);
  await expect(editor(page)).toHaveText("Start");
  await expect(page.locator("#save-error")).toBeHidden();
});

test("the document list opens offline, and other pages say what's wrong", async ({ browser }) => {
  const laptop = await browserWith(browser, "/");
  const page = await laptop.context.newPage();
  await newDocument(page);
  await page.getByLabel("Document title").fill("Kept");
  await page.getByLabel("Document title").press("Enter");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Kept" })).toBeVisible();
  await laptop.setOnline(false);
  await page.reload();
  await expect(page.getByRole("link", { name: "Kept" })).toBeVisible();
  await page.goto("/document/never-opened");
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
});

test("logging out removes documents from the device", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, "Ann", `${randomUUID()}@example.com`);
  await newDocument(page);
  await typeAtStart(page, "Secret");
  await isKept(page, "Secret");
  await page.goto("/");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  const left = await page.evaluate(async () => [
    (await indexedDB.databases()).length,
    await caches.match(/document/).then(Boolean),
  ]);
  expect(left).toEqual([0, false]);
});

test("a document opens when the browser's storage doesn't respond", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript(() => (IDBFactory.prototype.open = () => ({})));
  await page.goto(path);
  await saved(page);
  await typeAtStart(page, "Still ");
  await saved(page);
  await expect(editor(await open(browser, path))).toHaveText("Still Start");
});
