const { test, expect } = require("@playwright/test");
const { contents, createDocument, editor, open, saved, toStart, typeAtStart } = require("./helpers");

// Japanese, accents and most phone keyboards show what's being typed before it's final.
const compose = async (page) => {
  const keyboard = await page.context().newCDPSession(page);
  return {
    show: (text) => keyboard.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }),
    finish: (text) => keyboard.send("Input.insertText", { text }),
  };
};

for (const text of ["日本語", "e"])
  test(`people can type while someone composes "${text}"`, async ({ browser }) => {
    const path = await createDocument(browser, "First\nSecond");
    const [ann, bob] = [await open(browser, path), await open(browser, path)];
    await toStart(ann);
    await ann.evaluate(() => window.editor.setSelection(5, 0, "user"));
    const keyboard = await compose(ann);
    for (const part of text) await keyboard.show(part);
    await typeAtStart(bob, "Bob ");
    await saved(bob);
    await ann.waitForTimeout(300);
    await keyboard.show(text);
    await keyboard.finish(text);
    await expect(editor(bob)).toContainText(`First${text}`);
    await saved(ann);
    await expect.poll(() => contents(ann)).toEqual([{ insert: `Bob First${text}\nSecond\n` }]);
    expect(await contents(bob)).toEqual(await contents(ann));

    await ann.keyboard.type("!");
    await expect(editor(bob)).toContainText(`First${text}!`);
  });
