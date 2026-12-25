const { test, expect } = require("@playwright/test");
const { newPath } = require("./helpers");

const title = (page) => page.getByLabel("Document title");
const documents = (page) => page.locator("#documents li");

// Each person gets their own browser context, so their own cookies.
const open = async (browser, path, setUp = async () => {}) => {
  const page = await (await browser.newContext()).newPage();
  await setUp(page);
  await page.goto(path);
  await expect(page.locator("#people li").first()).toBeVisible();
  return page;
};

test("a new title appears for everyone and is kept", async ({ browser }) => {
  const path = await newPath(browser);
  const ann = await open(browser, path);
  const bob = await open(browser, path);
  await expect(ann).toHaveTitle("Untitled document - Google Docs Clone");

  await title(ann).pressSequentially("Trip <b>plan</b>");
  await expect(title(bob)).toHaveValue("Trip <b>plan</b>");
  await expect(bob).toHaveTitle("Trip <b>plan</b> - Google Docs Clone");

  await bob.reload();
  await expect(title(bob)).toHaveValue("Trip <b>plan</b>");
  await bob.goto("/");
  await expect(documents(bob)).toContainText(["Trip <b>plan</b>"]);
});

test("a document goes by its first line until it has a title", async ({ browser }) => {
  const page = await open(browser, await newPath(browser));
  await page.locator(".ql-editor").pressSequentially("# Trip to Lisbon");
  await page.keyboard.press("Enter");
  await page.keyboard.type("We leave on Friday");
  await expect(page).toHaveTitle("Trip to Lisbon - Google Docs Clone");
  await expect(page.locator("#status")).toHaveText("Saved");
  await page.getByRole("link", { name: "All documents" }).click();
  await expect(documents(page)).toContainText(["Trip to Lisbon"]);
});

test("someone else's rename does not interrupt typing", async ({ browser }) => {
  const path = await newPath(browser);
  const ann = await open(browser, path);
  const bob = await open(browser, path);

  await title(ann).pressSequentially("Ann");
  await title(bob).fill("Bob");
  await title(bob).press("Enter");
  await title(ann).pressSequentially("'s title");
  expect(await title(ann).inputValue()).toBe("Ann's title");
  await expect(title(bob)).toHaveValue("Ann's title");
});

test("titles converge when two people rename at once", async ({ browser }) => {
  const path = await newPath(browser);
  const pages = [await open(browser, path), await open(browser, path)];
  await Promise.all([
    title(pages[0]).pressSequentially("First title", { delay: 40 }),
    title(pages[1]).pressSequentially("Second title", { delay: 45 }),
  ]);

  await expect(async () => {
    await pages[0].waitForTimeout(400);
    const saved = await open(browser, path);
    const values = await Promise.all([...pages, saved].map((page) => title(page).inputValue()));
    await saved.context().close();
    expect(["First title", "Second title"]).toContain(values[0]);
    expect(new Set(values).size).toBe(1);
  }).toPass();
});

test("a rename that arrives before ours is confirmed wins", async ({ browser }) => {
  const path = await newPath(browser);
  let heldReplies = null;
  const ann = await open(browser, path, (page) =>
    page.routeWebSocket(/\/socket\/websocket/, (ws) => {
      ws.connectToServer().onMessage((message) => {
        if (heldReplies && message.includes('"phx_reply"')) heldReplies.push(() => ws.send(message));
        else ws.send(message);
      });
    }),
  );
  const bob = await open(browser, path);

  heldReplies = [];
  await title(ann).fill("Ann's title");
  await expect(title(bob)).toHaveValue("Ann's title");
  await title(bob).fill("Bob's title");
  await expect(title(await open(browser, path))).toHaveValue("Bob's title");
  await expect(title(ann)).toHaveValue("Ann's title");

  heldReplies.splice(0).forEach((send) => send());
  await expect(title(ann)).toHaveValue("Bob's title");
});

test("a title changed while disconnected is saved on reconnect", async ({ browser }) => {
  let socket;
  let online = true;
  let reconnect;
  const path = await newPath(browser);
  const ann = await open(browser, path, (page) =>
    page.routeWebSocket(/\/socket\/websocket/, async (ws) => {
      if (!online) await new Promise((resolve) => (reconnect = resolve));
      socket = ws;
      ws.connectToServer();
    }),
  );
  const bob = await open(browser, path);

  online = false;
  await socket.close({ code: 1001 });
  await title(ann).fill("Written offline");
  await title(ann).press("Enter");
  await expect.poll(() => reconnect).toBeTruthy();
  await expect(title(bob)).toHaveValue("");

  reconnect();
  await expect(title(bob)).toHaveValue("Written offline");
});

test("the home page lists only this browser's documents, latest first", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/");
  await expect(page.getByText("Documents and designs you open in this browser")).toBeVisible();

  for (const name of ["One", "Two"]) {
    await page.getByRole("button", { name: "New document" }).click();
    await expect(page.locator("#people li")).toBeVisible();
    await title(page).fill(name);
    await page.getByRole("link", { name: "All documents" }).click();
    await expect(documents(page).first()).toContainText(name);
  }
  await expect(documents(page)).toContainText(["Two", "One"]);

  await page.getByRole("link", { name: "One" }).click();
  await expect(title(page)).toHaveValue("One");
  await page.goBack();
  await expect(documents(page)).toContainText(["One", "Two"]);

  const other = await (await browser.newContext()).newPage();
  await other.goto("/");
  await expect(documents(other)).toHaveCount(0);
});
