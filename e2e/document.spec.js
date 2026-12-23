const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");

const SOCKET = /\/socket\/websocket/;

let path;
test.beforeEach(() => {
  path = `/document/e2e-${randomUUID()}`;
});

const editor = (page) => page.locator(".ql-editor");

const openDocument = async (context) => {
  const page = await context.newPage();
  await page.goto(path);
  await expect(editor(page)).toContainText("Welcome to Google Docs Clone");
  return page;
};

const typeAtStart = async (page, text) => {
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await page.keyboard.type(text);
};

// Every open page, and a fresh load from the server, must show the same text.
const expectConverged = async (context, pages, ...fragments) => {
  const fresh = async () => {
    const page = await openDocument(context);
    const text = await editor(page).innerText();
    await page.close();
    return text;
  };
  await expect(async () => {
    const texts = await Promise.all([...pages.map((p) => editor(p).innerText()), fresh()]);
    for (const fragment of fragments) expect(texts[0]).toContain(fragment);
    expect(new Set(texts).size).toBe(1);
  }).toPass();
};

test("loads the document and renders its preview", async ({ context }) => {
  const page = await openDocument(context);
  await expect(page.locator("#preview h1").first()).toHaveText("Welcome to Google Docs Clone");
});

test("concurrent edits converge", async ({ context }) => {
  const a = await openDocument(context);
  const b = await openDocument(context);
  await Promise.all([typeAtStart(a, "from-a "), typeAtStart(b, "from-b ")]);
  await expect(async () => {
    const letters = (await editor(a).innerText()).split("Welcome")[0].replace(/[^a-z-]/g, "");
    expect([...letters].sort().join("")).toBe([..."from-afrom-b"].sort().join(""));
  }).toPass();
  await expectConverged(context, [a, b]);
});

test("text after an emoji stays in place", async ({ context }) => {
  const page = await openDocument(context);
  await typeAtStart(page, "");
  await page.keyboard.insertText("😀👩‍👩‍👧abc");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("X");
  await expectConverged(context, [page], "😀👩‍👩‍👧abXc");
});

test("scripts in a document do not run", async ({ context }) => {
  const page = await openDocument(context);
  await typeAtStart(page, `<img src=x onerror="window.injected = true">`);
  await expect(page.locator('#preview img[src="x"]')).toBeAttached();
  await expect(page.locator("#preview [onerror]")).toHaveCount(0);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
});

test("formatting and pasted images do not block later edits", async ({ context }) => {
  const page = await openDocument(context);
  await typeAtStart(page, "plain ");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await editor(page).evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", '<b>pasted</b><img src="data:image/png;base64,AA==">');
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(editor(page)).toContainText("pasted");
  await typeAtStart(page, "later ");
  await expectConverged(context, [page], "later ", "pasted", "plain ");
  await expect(page.locator("#save-error")).toBeHidden();
});

test("a rejected edit pauses editing and tells the user", async ({ context }) => {
  const page = await context.newPage();
  await page.routeWebSocket(SOCKET, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message.replace('"insert"', '"unsupported"')));
  });
  await page.goto(path);
  await typeAtStart(page, "x");
  await expect(page.locator("#save-error")).toBeVisible();
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
});

test("edits made between page load and socket join are not missed", async ({ context }) => {
  let connect;
  const canConnect = new Promise((resolve) => (connect = resolve));
  const late = await context.newPage();
  await late.routeWebSocket(SOCKET, async (ws) => {
    await canConnect;
    ws.connectToServer();
  });
  await late.goto(path);

  const early = await openDocument(context);
  await typeAtStart(early, "early ");
  await expectConverged(context, [early], "early ");

  connect();
  await expectConverged(context, [early, late], "early ");
});

test("edits made while disconnected survive a reconnect", async ({ context }) => {
  let socket;
  let online = true;
  let reconnect;
  const page = await context.newPage();
  await page.routeWebSocket(SOCKET, async (ws) => {
    if (!online) await new Promise((resolve) => (reconnect = resolve));
    socket = ws;
    ws.connectToServer();
  });
  await page.goto(path);
  await typeAtStart(page, "before ");
  await expectConverged(context, [page], "before ");

  online = false;
  await socket.close({ code: 1001 });
  const peer = await openDocument(context);
  await typeAtStart(peer, "peer ");
  await typeAtStart(page, "offline ");
  await expect.poll(() => reconnect).toBeTruthy();
  reconnect();

  await expectConverged(context, [page, peer], "before ", "peer ", "offline ");
});

test("other websites cannot open live connections", async ({ request, baseURL }) => {
  const connectFrom = async (origin) => {
    const response = await request.get("/socket/websocket?vsn=2.0.0", { headers: { origin } });
    return response.status();
  };
  expect(await connectFrom("https://other.example")).toBe(403);
  expect(await connectFrom(baseURL)).not.toBe(403);
});
