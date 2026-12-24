const { test, expect } = require("@playwright/test");
const { contents, newPath, saved } = require("./helpers");

const ROUNDS = Number(process.env.ROUNDS) || 6;

// Runs in the page. Makes random edits the way the toolbar and keyboard do.
const editRandomly = async ([seed, steps]) => {
  const random = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  const pick = (list) => list[random(list.length)];
  const INLINE = [["bold", true], ["italic", true], ["code", true], ["color", "#e60000"], ["link", "https://example.com"]];
  const LINE = [["header", 1], ["header", 2], ["list", "bullet"], ["list", "checked"], ["blockquote", true],
    ["code-block", true], ["align", "center"], ["indent", "+1"]];

  // Nobody can put their cursor inside an emoji.
  const boundary = (index) => (/[\udc00-\udfff]/.test(window.editor.getText(index, 1)) ? index + 1 : index);

  // The way browsers type a character that takes several keys. Others go on meanwhile.
  const compose = async (index, text) => {
    window.editor.setSelection(index, 0, "silent");
    const { anchorNode: node, anchorOffset: offset } = getSelection();
    if (!(node instanceof Text)) return;
    const send = (type) => window.editor.root.dispatchEvent(new CompositionEvent(type));
    send("compositionstart");
    node.insertData(offset, text[0]);
    await new Promise((resolve) => setTimeout(resolve, random(40)));
    node.replaceData(offset, 1, text);
    send("compositionend");
    await new Promise((resolve) => setTimeout(resolve));
  };

  for (let step = 0; step < steps; step++) {
    const length = window.editor.getLength();
    const index = boundary(random(length));
    const size = boundary(Math.min(index + random(8), length - 1)) - index;
    const [name, value] = pick(random(2) ? INLINE : LINE);
    const kind = random(16);

    if (kind < 4) window.editor.insertText(index, pick(["a", "bc ", "word", "\n", "😀", "é"]), "user");
    else if (kind < 6) window.editor.deleteText(index, size, "user");
    else if (kind < 9 && INLINE.some(([inline]) => inline === name))
      window.editor.formatText(index, size, name, random(3) ? value : false, "user");
    else if (kind < 9) {
      window.editor.setSelection(index, size, "silent");
      window.editor.format(name, random(3) ? value : false, "user");
    } else if (kind === 9) window.editor.insertEmbed(index, "divider", true, "user");
    else if (kind === 10) window.editor.history.undo();
    else if (kind === 11) window.editor.history.redo();
    else if (kind > 13) await compose(index, pick(["é", "日本", "word"]));
    else {
      const table = window.editor.getModule("table");
      const cell = document.querySelectorAll(".ql-editor td")[random(12)];
      window.editor.setSelection(cell ? window.editor.constructor.find(cell).offset(window.editor.scroll) : index, 0, "silent");
      if (!cell) table.insertTable(2, 2);
      else table[pick(["insertRowBelow", "insertColumnRight", "deleteRow", "deleteColumn", "deleteTable"])]();
    }

    if (random(3) === 0) await new Promise((resolve) => setTimeout(resolve, random(25)));
  }
};

test("random edits by several people end up the same for everyone", async ({ browser }) => {
  test.setTimeout(20_000 + ROUNDS * 5_000);
  const path = await newPath(browser);
  const sockets = new Map();
  const open = async () => {
    const page = await (await browser.newContext()).newPage();
    await page.routeWebSocket(/\/socket\//, (socket) => {
      sockets.set(page, socket);
      const server = socket.connectToServer();
      const sent = [];
      socket.onMessage((message) => {
        sent.push(message);
        server.send(message);
      });
      server.onMessage((message) => {
        const refused = /"error",\{.*"id":"([^"]+)"/.exec(message)?.[1];
        if (refused) console.log("refused:", message, sent.find((edit) => edit.includes(refused)));
        socket.send(message);
      });
    });
    page.on("pageerror", (error) => console.log("page error:", error.message));
    await page.goto(path);
    await saved(page);
    return page;
  };
  const people = [await open(), await open(), await open()];
  const seed = Number(process.env.SEED) || Date.now() % 1e6;

  for (let round = 0; round < ROUNDS; round++) {
    // Sometimes a page is reloaded while someone types. Then it goes on where it was.
    const reloaded = round % 3 === 2 && people[(round + 1) % people.length];
    const editing = people.map((page, i) => {
      const edits = page.evaluate(editRandomly, [seed + round * 10 + i, 40]);
      return page === reloaded ? edits.catch(() => {}) : edits;
    });
    await people[0].waitForTimeout(100);
    if (round % 2) await sockets.get(people[round % people.length]).close({ code: 1001 });
    if (reloaded) await reloaded.reload();
    await Promise.all(editing);
    for (const page of people) await saved(page);
    await people[0].waitForTimeout(150);

    const reader = await open();
    const expected = await contents(reader);
    await reader.context().close();
    for (const page of people) {
      expect(await contents(page), `seed ${seed}, round ${round}`).toEqual(expected);
      await expect(page.locator("#save-error")).toBeHidden();
    }
  }
});
