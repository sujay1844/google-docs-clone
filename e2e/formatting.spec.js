const { test, expect } = require("@playwright/test");
const { contents, createDocument, editor, newDocument, newPath, open, paste, saved, toStart, typeAtStart } = require("./helpers");

const press = (page, name) => page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name, exact: true }).click();

test.beforeEach(async ({ page }) => {
  await newDocument(page);
  await editor(page).focus();
});

test("Markdown turns into formatting while typing", async ({ page }) => {
  await page.keyboard.type("## Plan\nSome **bold**, _italic_, ~~gone~~ and `code` words\n> Quote\n\n[ ] Task\n\n--");
  await page.keyboard.type("-\nEnd");
  expect(await contents(page)).toEqual([
    { insert: "Plan" },
    { attributes: { header: 2 }, insert: "\n" },
    { insert: "Some " },
    { attributes: { bold: true }, insert: "bold" },
    { insert: ", " },
    { attributes: { italic: true }, insert: "italic" },
    { insert: ", " },
    { attributes: { strike: true }, insert: "gone" },
    { insert: " and " },
    { attributes: { code: true }, insert: "code" },
    { insert: " words\nQuote" },
    { attributes: { blockquote: true }, insert: "\n" },
    { insert: "Task" },
    { attributes: { list: "unchecked" }, insert: "\n" },
    { insert: { divider: true } },
    { insert: "\nEnd\n" },
  ]);
  await saved(page);
});

test("undo after a shortcut gives back what was typed", async ({ page }) => {
  await page.keyboard.type("# ");
  await expect(editor(page).locator("h1")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  expect(await contents(page)).toEqual([{ insert: "# \n" }]);

  await page.keyboard.type("**x**");
  await expect(editor(page).locator("strong")).toHaveText("x");
  await page.keyboard.press("ControlOrMeta+z");
  expect(await contents(page)).toEqual([{ insert: "# **x**\n" }]);
});

test("ordinary text and code are left alone", async ({ page }) => {
  const text = "2 * 3 * 4, snake_case_name, a ** b ** c, 5 > 4";
  await page.keyboard.type(text);
  expect(await contents(page)).toEqual([{ insert: `${text}\n` }]);

  await page.keyboard.press("Enter");
  await page.keyboard.type("``` # not a **heading**");
  await expect(editor(page).locator(".ql-code-block")).toHaveText("# not a **heading**");
});

test("the toolbar formats text", async ({ page }) => {
  await page.keyboard.type("Hello");
  await page.keyboard.press("ControlOrMeta+a");
  for (const name of ["Bold", "Underline", "Bulleted list"]) await press(page, name);
  await expect(page.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  expect(await contents(page)).toEqual([
    { attributes: { bold: true, underline: true }, insert: "Hello" },
    { attributes: { list: "bullet" }, insert: "\n" },
  ]);

  await page.evaluate(() => window.editor.history.cutoff()); // Undo groups quick changes
  await press(page, "Clear formatting");
  expect(await contents(page)).toEqual([{ insert: "Hello\n" }]);

  await press(page, "Undo");
  await expect(editor(page).locator("li strong")).toHaveText("Hello");
  await press(page, "Redo");
  await expect(editor(page).locator("strong")).toHaveCount(0);
});

test("typed addresses become safe links", async ({ page }) => {
  await page.keyboard.type("site");
  for (const [typed, link] of [
    ["example.com/a b", "https://example.com/a%20b"],
    ["ann@example.com", "mailto:ann@example.com"],
    ["javascript:alert(1)", "https://javascript:alert(1)"],
  ]) {
    await page.keyboard.press("ControlOrMeta+a");
    await press(page, "Link");
    await page.locator(".ql-tooltip input").fill(typed);
    await page.keyboard.press("Enter");
    await expect(editor(page).locator("a")).toHaveAttribute("href", link);
    await saved(page);
    await page.evaluate(() => window.editor.formatText(0, 4, "link", false, "user"));
  }
});

test("pasting keeps supported formatting only", async ({ page }) => {
  await paste(
    page,
    `<h1 style="font-family: Papyrus; color: rgb(255, 0, 0)">Title</h1>
     <p onclick="x()"><b>bold</b> <a href="javascript:alert(1)">bad</a> <a href="https://a.example/">good</a></p>
     <img src="data:image/png;base64,AA=="><img src="x" onerror="window.injected = true">
     <script>window.injected = true</script><iframe src="https://example.com"></iframe>`,
  );
  await expect(editor(page).locator("h1")).toHaveText("Title");
  await expect(editor(page).locator("strong")).toHaveText("bold");
  await expect(editor(page).getByText("good")).toHaveAttribute("href", "https://a.example/");
  await expect(editor(page).locator("[onerror], [onclick], script, iframe, img, [href^=javascript]")).toHaveCount(0);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  await saved(page);
});

test("tables can be filled in together", async ({ browser }) => {
  const path = await newPath(browser);
  const ann = await open(browser, path);
  await editor(ann).focus();
  await press(ann, "Table");
  await expect(editor(ann).locator("td")).toHaveCount(9);
  const bob = await open(browser, path);

  for (const [page, cell] of [[ann, 0], [bob, 4]]) await editor(page).locator("td").nth(cell).click();
  await Promise.all([ann.keyboard.type("first"), bob.keyboard.type("middle")]);
  for (const page of [ann, bob]) {
    await expect(editor(page).locator("td").nth(0)).toHaveText("first");
    await expect(editor(page).locator("td").nth(4)).toHaveText("middle");
  }
  await saved(ann);
  await saved(bob);
  expect(await contents(ann)).toEqual(await contents(bob));

  const tools = ann.getByRole("toolbar", { name: "Table" });
  await tools.getByRole("button", { name: "Row below" }).click();
  await expect(editor(bob).locator("tr")).toHaveCount(4);
  await tools.getByRole("button", { name: "Delete column" }).click();
  await expect(editor(bob).locator("td")).toHaveCount(8);
  await tools.getByRole("button", { name: "Delete table" }).click();
  await expect(editor(bob).locator("table")).toHaveCount(0);
  await expect(tools).toBeHidden();
});

test("undo leaves other people's edits alone", async ({ browser }) => {
  const path = await createDocument(browser, "Start");
  const ann = await open(browser, path);
  const bob = await open(browser, path);
  await typeAtStart(ann, "ann ");
  await expect(editor(bob)).toHaveText("ann Start");
  await typeAtStart(bob, "bob ");
  await expect(editor(ann)).toHaveText("bob ann Start");

  await editor(ann).focus();
  await ann.keyboard.press("ControlOrMeta+z");
  await expect(editor(ann)).toHaveText("bob Start");
  await expect(editor(bob)).toHaveText("bob Start");
  await ann.keyboard.press("ControlOrMeta+Shift+z");
  await expect(editor(bob)).toHaveText("bob ann Start");
});

test("the outline lists headings and jumps to them", async ({ page }) => {
  const outline = page.getByRole("navigation", { name: "Outline" });
  await expect(outline).toContainText("Headings will show up here");
  await page.keyboard.type(`# First\n${"line\n".repeat(60)}## Last one\nEnd`);
  await expect(outline.getByRole("button")).toHaveText(["First", "Last one"]);
  await expect(page.locator("#outline [data-word-count]")).toHaveText("64 words");

  await toStart(page);
  await outline.getByRole("button", { name: "Last one" }).click();
  await expect(editor(page).getByRole("heading", { name: "Last one" })).toBeInViewport();
  await page.keyboard.type("The ");
  await expect(outline.getByRole("button")).toHaveText(["First", "The Last one"]);
});

test("the list of text styles has quotes and code blocks too", async ({ page }) => {
  const styles = page.locator(".ql-header");
  const label = styles.locator(".ql-picker-label");
  const pick = async (value) => {
    await label.click();
    await styles.locator(`.ql-picker-item${value ? `[data-value="${value}"]` : ":not([data-value])"}`).click();
  };
  await page.keyboard.type("Hello");
  for (const [value, tag] of [["blockquote", "blockquote"], ["2", "h2"], ["code-block", ".ql-code-block"]]) {
    await pick(value);
    await expect(editor(page).locator(tag)).toHaveText("Hello");
    await expect(label).toHaveAttribute("data-value", value);
  }
  await pick("");
  await expect(editor(page).locator("p")).toHaveText("Hello");
  await expect(label).not.toHaveAttribute("data-value");
  await saved(page);
  expect(await contents(page)).toEqual([{ insert: "Hello\n" }]);
});

test("a new document is ready to type in, and so is the empty part of the page", async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type("Hello");
  await expect(editor(page)).toHaveText("Hello");

  await page.getByLabel("Document title").click();
  const { x, y, width, height } = await page.locator("#page > div").boundingBox();
  await page.mouse.click(x + width / 2, y + Math.min(height, 500));
  await page.keyboard.type(" there");
  await expect(editor(page)).toHaveText("Hello there");

  await page.getByLabel("Document title").press("Enter");
  await page.keyboard.type("!");
  await expect(editor(page)).toContainText("!");
});

test("links can be added with and without selected text", async ({ page }) => {
  const box = page.locator(".ql-tooltip");
  await press(page, "Link");
  await box.getByRole("textbox").fill("example.com");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" map");
  await expect(editor(page).locator("a")).toHaveText("example.com");
  await expect(editor(page).locator("a")).toHaveAttribute("href", "https://example.com");

  await page.evaluate(() => window.editor.setSelection(12, 3, "user"));
  await page.keyboard.press("ControlOrMeta+k");
  await expect(box.getByRole("textbox")).toHaveValue("");
  // The whole box is there, also under the last line.
  for (const part of [box.getByRole("textbox"), box.locator(".ql-action")]) {
    const { x, y, width, height } = await part.boundingBox();
    const isOnTop = ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".ql-tooltip"));
    expect(await page.evaluate(isOnTop, [x + width / 2, y + height - 2])).toBe(true);
  }
  await page.keyboard.type("example.org/map");
  await page.keyboard.press("Enter");
  await expect(editor(page).getByRole("link", { name: "map" })).toHaveAttribute("href", "https://example.org/map");
});
