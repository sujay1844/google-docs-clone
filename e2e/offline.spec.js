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
  await saved(page);
  await expect.poll(() => kept(page).then((tabs) => tabs.some(([, unsent]) => unsent))).toBe(false);
  await page.goto("/");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  const left = await page.evaluate(async () => [
    (await indexedDB.databases()).length,
    await caches.match(/document/).then(Boolean),
  ]);
  expect(left).toEqual([0, false]);
});

test("logging out warns about edits that weren't sent", async ({ browser }) => {
  const laptop = await browserWith(browser, "/");
  const page = await laptop.context.newPage();
  await logIn(page, "Ann", `${randomUUID()}@example.com`);
  const path = await newDocument(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await laptop.setOnline(false);
  await typeAtStart(page, "Unsent");
  await isKept(page, "Unsent");
  await laptop.setOnline(true);
  await page.goto("/");
  let warning;
  page.once("dialog", (dialog) => (warning = dialog.message()) && dialog.dismiss());
  await page.getByRole("button", { name: "Log out" }).click();
  await expect.poll(() => warning).toContain("A document has edits that weren't sent");
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();

  await page.goto(path);
  await expect(editor(page)).toHaveText("Unsent");
  await saved(page);
  await expect.poll(() => kept(page).then((tabs) => tabs.some(([, unsent]) => unsent))).toBe(false);
  await page.goto("/");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("a document that someone may no longer open is gone from their device", async ({ browser }) => {
  const ann = await (await browser.newContext()).newPage();
  await logIn(ann, "Ann", `${randomUUID()}@example.com`);
  const path = await newDocument(ann);
  await typeAtStart(ann, "Secret");
  const share = async (role) => {
    await ann.getByRole("button", { name: "Share", exact: true }).click();
    await ann.getByLabel("Anyone with the link").selectOption(role);
    await ann.getByRole("button", { name: "Done" }).click();
  };
  await share("Can edit");

  for (const isOpen of [true, false]) {
    const laptop = await browserWith(browser, path);
    let page = await laptop.open();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await isKept(page, "Secret");
    await expect.poll(() => page.evaluate(() => caches.match(location.pathname).then(Boolean))).toBe(true);
    if (!isOpen) await page.close();
    await share("Can't open it, unless you added them above");
    if (isOpen) await expect(page.locator("#no-access")).toBeVisible();
    else {
      page = await laptop.context.newPage();
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "You can't open this document" })).toBeVisible();
    }
    await expect.poll(() => kept(page)).toEqual([]);
    await laptop.setOnline(false);
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
    await share("Can edit");
  }
});

test("someone else who logs in doesn't get the last person's documents", async ({ browser }) => {
  const laptop = await browserWith(browser, "/");
  const page = await laptop.context.newPage();
  await logIn(page, "Ann", `${randomUUID()}@example.com`);
  const path = await newDocument(page);
  await typeAtStart(page, "Secret");
  await isKept(page, "Secret");
  await page.reload();
  await saved(page);
  await laptop.context.clearCookies(); // The login expired
  await page.goto("/");
  await logIn(page, "Bob", `${randomUUID()}@example.com`);
  await expect.poll(() => page.evaluate((path) => caches.match(path).then(Boolean), path)).toBe(false);
  await expect.poll(() => kept(page)).toEqual([]);
});

test("edits wait while someone can't edit", async ({ browser }) => {
  const ann = await (await browser.newContext()).newPage();
  await logIn(ann, "Ann", `${randomUUID()}@example.com`);
  const path = await newDocument(ann);
  await typeAtStart(ann, "Start");
  const share = async (role) => {
    await ann.getByRole("button", { name: "Share", exact: true }).click();
    await ann.getByLabel("Anyone with the link").selectOption(role);
    await ann.getByRole("button", { name: "Done" }).click();
  };
  await share("Can edit");
  const laptop = await browserWith(browser, path);
  const page = await laptop.open();
  await laptop.setOnline(false);
  await typeAtStart(page, "Mine ");
  await isKept(page, "Mine Start");
  await share("Can view");
  await laptop.setOnline(true);
  await expect(page.locator("#save-error")).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await saved(page);
  await expect(editor(page)).toHaveText("Start");
  await expect(page.locator("#save-error")).toBeHidden();
  await share("Can edit");
  await page.reload();
  await expect(editor(ann)).toHaveText("Mine Start");
});

test("a title typed offline arrives after the tab was closed", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const laptop = await browserWith(browser, path);
  let page = await laptop.open();
  await laptop.setOnline(false);
  await page.getByLabel("Document title").fill("Typed offline");
  await page.waitForTimeout(500);
  await page.close();
  await laptop.setOnline(true);
  const peer = await open(browser, path);
  page = await laptop.open();
  await expect(peer.getByLabel("Document title")).toHaveValue("Typed offline");
  await peer.getByLabel("Document title").fill("Newer");
  await expect(page.getByLabel("Document title")).toHaveValue("Newer");
  await page.reload();
  await saved(page);
  await expect(page.getByLabel("Document title")).toHaveValue("Newer");
});

test("an edit of a closed tab isn't made twice when the next tab closes too", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const context = await browser.newContext();
  let silent = true;
  await context.routeWebSocket(/\/socket\/websocket/, (socket) => {
    const server = socket.connectToServer();
    let isMuted = false;
    server.onMessage((message) => {
      isMuted ||= silent && message.includes("Second ");
      if (!isMuted) socket.send(message);
    });
  });
  let page = await context.newPage();
  await page.goto(path);
  await saved(page);
  await expect.poll(() => kept(page).then(({ length }) => length)).toBe(1);
  await page.evaluate(async (document) => {
    const open = indexedDB.open("documents");
    await new Promise((resolve) => (open.onsuccess = resolve));
    const tabs = open.result.transaction("tabs", "readwrite").objectStore("tabs");
    const insert = (text) => [{ insert: text }];
    const tab = { document, user: null, revision: window.props.revision };
    tabs.put({ ...tab, id: "old", at: 1, contents: [], unsent: { pending: insert("First "), pendingId: "old-1", buffer: insert("Second ") } });
    tabs.put({ ...tab, id: "new", at: 2, contents: insert("Third Start\n"), unsent: { pending: insert("Third "), pendingId: "new-1" } });
    await new Promise((resolve) => (tabs.transaction.oncomplete = resolve));
  }, path.split("/").at(-1));
  await page.close();

  const reader = await open(browser, path);
  page = await context.newPage();
  await page.goto(path);
  await expect(editor(reader)).toContainText("Second ");
  await page.waitForTimeout(300);
  await page.close();
  silent = false;
  page = await context.newPage();
  await page.goto(path);
  await saved(page);
  await typeAtStart(page, "!");
  await expect(editor(reader)).toContainText("!");
  const text = await editor(reader).innerText();
  for (const word of ["First ", "Second ", "Third "]) expect(text.split(word)).toHaveLength(2);
});

test("the page says so when the browser doesn't keep anything", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const laptop = await browserWith(browser, path);
  await laptop.context.addInitScript(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException("Full", "QuotaExceededError"); };
  });
  const page = await laptop.open();
  await laptop.setOnline(false);
  await typeAtStart(page, "Lost? ");
  await expect(page.locator("#status")).toHaveText("Offline");
  let isAsked = false;
  page.once("dialog", (dialog) => (isAsked = dialog.type() === "beforeunload") && dialog.accept());
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => isAsked).toBe(true);
});

test("scripts and styles open offline without the browser's own cache", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const laptop = await browserWith(browser, path);
  const page = await laptop.open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await saved(page);
  await laptop.setOnline(false);
  const load = () =>
    page.evaluate(async () => {
      const files = [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map(({ src, href }) => src || href);
      return Promise.all(files.map((file) => fetch(file, { cache: "no-store" }).then(({ ok }) => ok, () => false)));
    });
  await expect.poll(load).toEqual([true, true]);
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

test("the copy for offline doesn't repeat a message that was shown once", async ({ browser }) => {
  const page = await open(browser, await createDocument(browser, "Start"));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole("link", { name: "Version history" }).click();
  await page.getByLabel("Point in time").press("Home");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(page.locator("#message")).toContainText("Went back to an older version.");
  const copy = () => page.evaluate(() => caches.match(location.pathname).then((response) => response?.text()));
  await expect.poll(copy).toContain('id="message"');
  await expect.poll(copy).not.toContain("Went back");
});
