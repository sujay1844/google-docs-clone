const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");

let path;
test.beforeEach(() => {
  path = `/document/e2e-${randomUUID()}`;
});

const editor = (page) => page.locator(".ql-editor");
const people = (page) => page.locator("#people li");

// Network behaviors for `join`. Tests can swap them while a page is running.
const pass = (message, send) => send(message);
const delay = (ms) => (message, send) => setTimeout(() => send(message), ms);
const dropCursors = (message, send) => message.includes('"cursor"') || send(message);
const hold = (matching = "") => {
  const queue = [];
  const behavior = (message, send) =>
    message.includes(matching) ? queue.push(() => send(message)) : send(message);
  behavior.release = () => queue.splice(0).forEach((send) => send());
  return behavior;
};

const join = async (browser, name, network = { toServer: pass, toPage: pass }) => {
  const context = await browser.newContext();
  await context.addInitScript((name) => localStorage.setItem("name", name), name);
  const page = await context.newPage();
  await page.routeWebSocket(/\/socket\/websocket/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => network.toServer(message, (m) => server.send(m)));
    server.onMessage((message) => network.toPage(message, (m) => ws.send(m)));
  });
  await page.goto(path);
  await expect(people(page).filter({ hasText: `${name} (you)` })).toBeVisible();
  return page;
};

// Puts the cursor `offset` characters into the document's first line.
const placeCursor = async (page, offset) => {
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  for (let i = 0; i < offset; i++) await page.keyboard.press("ArrowRight");
};

const ownTextBeforeCursor = (page) =>
  page.evaluate(() => {
    const { focusNode, focusOffset } = getSelection();
    return focusNode.textContent.slice(0, focusOffset);
  });

// The text to the left of where `page` draws `name`'s cursor.
const textBeforeCursorOf = (page, name) =>
  page.evaluate((name) => {
    const cursor = [...document.querySelectorAll(".ql-cursor:not(.hidden)")].find(
      (el) => el.querySelector(".ql-cursor-name").textContent === name,
    );
    if (!cursor) return null;
    const { x, y, width, height } = cursor
      .querySelector(".ql-cursor-caret")
      .getBoundingClientRect();
    const overlay = document.querySelector(".ql-cursors");
    overlay.style.pointerEvents = "none";
    const position = document.caretPositionFromPoint(x + width / 2, y + height / 2);
    overlay.style.pointerEvents = "";
    return position.offsetNode.textContent.slice(0, position.offset);
  }, name);

test("lists the people in the document", async ({ browser }) => {
  const ann = await join(browser, "Ann");
  await expect(people(ann)).toHaveCount(1);

  const bob = await join(browser, "Bob");
  await expect(people(bob)).toHaveCount(2);
  await expect(people(ann).filter({ hasText: "Bob" })).toBeVisible();

  await bob.context().close();
  await expect(people(ann)).toHaveCount(1);
});

test("names are shown as plain text", async ({ browser }) => {
  const name = "<img src=x>";
  await join(browser, name);
  const ann = await join(browser, "Ann");
  await expect(people(ann).filter({ hasText: name })).toBeVisible();
  await expect(ann.locator("#people img, .ql-cursors img")).toHaveCount(0);
});

test("a newcomer sees existing cursors until their owner leaves", async ({ browser }) => {
  const ann = await join(browser, "Ann");
  await placeCursor(ann, 4);

  const bob = await join(browser, "Bob");
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("# We");

  await ann.context().close();
  await expect(bob.locator(".ql-cursor")).toHaveCount(0);
});

test("shows what others have selected", async ({ browser }) => {
  const ann = await join(browser, "Ann");
  const bob = await join(browser, "Bob");
  await placeCursor(ann, 2);
  for (let i = 0; i < 7; i++) await ann.keyboard.press("Shift+ArrowRight");

  const highlighted = () =>
    bob.evaluate(() =>
      [...CSS.highlights.values()].flatMap((highlight) => [...highlight]).map(String).join(),
    );
  await expect.poll(highlighted).toBe("Welcome");

  await placeCursor(bob, 4);
  await bob.keyboard.type("--");
  await expect.poll(highlighted).toBe("We--lcome");
});

test("typing moves only the author's cursor when two share a spot", async ({ browser }) => {
  const ann = await join(browser, "Ann");
  const bob = await join(browser, "Bob");
  const cat = await join(browser, "Cat");
  await placeCursor(ann, 2);
  await placeCursor(bob, 2);
  await expect.poll(() => textBeforeCursorOf(cat, "Ann")).toBe("# ");
  await expect.poll(() => textBeforeCursorOf(cat, "Bob")).toBe("# ");

  await ann.keyboard.type("new ");
  for (const page of [bob, cat]) {
    await expect.poll(() => textBeforeCursorOf(page, "Ann")).toBe("# new ");
  }
  for (const page of [ann, cat]) {
    expect(await textBeforeCursorOf(page, "Bob")).toBe("# ");
  }
  expect(await ownTextBeforeCursor(bob)).toBe("# ");
});

test("a cursor follows its author's typing without waiting for an update", async ({ browser }) => {
  const network = { toServer: pass, toPage: pass };
  const ann = await join(browser, "Ann", network);
  const bob = await join(browser, "Bob");
  await placeCursor(ann, 2);
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("# ");

  network.toServer = dropCursors;
  await ann.keyboard.type("new ");
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("# new ");
});

test("a cursor sent before someone else's edit arrived is adjusted for it", async ({ browser }) => {
  const network = { toServer: pass, toPage: pass };
  const ann = await join(browser, "Ann", network);
  const bob = await join(browser, "Bob");
  const cat = await join(browser, "Cat");
  await placeCursor(ann, 2);
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("# ");

  network.toPage = hold();
  await placeCursor(cat, 0);
  await cat.keyboard.type("cat ");
  await expect(editor(bob)).toContainText("cat # Welcome");

  await ann.keyboard.press("ArrowRight");
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("cat # W");

  network.toPage.release();
  await expect.poll(() => ownTextBeforeCursor(ann)).toBe("cat # W");
});

test("a cursor is adjusted for our own edits still being sent", async ({ browser }) => {
  const network = { toServer: pass, toPage: pass };
  const ann = await join(browser, "Ann");
  const bob = await join(browser, "Bob", network);
  await placeCursor(ann, 2);
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("# ");

  network.toServer = hold();
  await placeCursor(bob, 0);
  await bob.keyboard.type("bob ");
  await ann.keyboard.press("ArrowRight");
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("bob # W");
});

test("a cursor is not sent ahead of the edits it depends on", async ({ browser }) => {
  const network = { toServer: pass, toPage: pass };
  const ann = await join(browser, "Ann", network);
  const bob = await join(browser, "Bob");
  await placeCursor(ann, 0);
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("");

  network.toServer = hold('"operation"');
  await ann.keyboard.type("ann ");
  await ann.keyboard.press("ArrowLeft");
  await ann.waitForTimeout(300);
  expect(await textBeforeCursorOf(bob, "Ann")).toBe("");

  network.toServer.release();
  network.toServer = pass;
  await expect.poll(() => textBeforeCursorOf(bob, "Ann")).toBe("ann");
});

test("cursors end up in the right place when everyone types at once", async ({ browser }) => {
  const names = ["Ann", "Bob", "Cat"];
  const pages = await Promise.all(names.map((name) => join(browser, name, { toServer: delay(80), toPage: delay(80) })));
  await Promise.all(pages.map((page, i) => placeCursor(page, 2 + i * 8)));
  await Promise.all(
    pages.map((page, i) => page.keyboard.type(names[i].repeat(5), { delay: 15 + i * 10 })),
  );

  await expect(async () => {
    const lines = await Promise.all(pages.map((page) => editor(page).locator("p").first().innerText()));
    expect(new Set(lines).size).toBe(1);
    for (const [i, owner] of pages.entries()) {
      const actual = await ownTextBeforeCursor(owner);
      expect(actual.endsWith(names[i])).toBe(true);
      for (const page of pages.filter((page) => page !== owner)) {
        expect(await textBeforeCursorOf(page, names[i])).toBe(actual);
      }
    }
  }).toPass();
});

test("edits and cursors that arrive during a phone preview are placed right", async ({ browser }) => {
  const ann = await join(browser, "Ann");
  await ann.setViewportSize({ width: 375, height: 667 });
  const bob = await join(browser, "Bob");
  await placeCursor(bob, 2);
  await expect.poll(() => textBeforeCursorOf(ann, "Bob")).toBe("# ");

  await ann.locator("#panes label", { hasText: "Preview" }).click();
  await bob.keyboard.type("Hello ");
  await expect(ann.locator("#preview")).toContainText("Hello Welcome");

  await ann.locator("#panes label", { hasText: "Edit" }).click();
  await expect.poll(() => textBeforeCursorOf(ann, "Bob")).toBe("# Hello ");
});
