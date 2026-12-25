const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");
const { editor, logIn, newDocument, open, saved, typeAtStart } = require("./helpers");

const newPage = async (browser) => (await browser.newContext()).newPage();
const newEmail = () => `${randomUUID()}@example.com`;

let ann;
let path;
test.beforeEach(async ({ browser }) => {
  ann = await newPage(browser);
  await logIn(ann, "Ann", newEmail());
  path = await newDocument(ann);
  await typeAtStart(ann, "Secret plan");
  await saved(ann);
});

const noAccess = (page) => page.getByRole("heading", { name: "You can't open this document" });
const share = async (email, role) => {
  await ann.getByRole("button", { name: "Share", exact: true }).first().click();
  const dialog = ann.getByRole("dialog");
  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByLabel("What they can do", { exact: true }).selectOption(role);
  await dialog.getByRole("button", { name: "Share" }).click();
  await expect(dialog.getByRole("listitem")).toContainText(email);
  await dialog.getByRole("button", { name: "Done" }).click();
};
const setLink = async (role) => {
  await ann.getByRole("button", { name: "Share", exact: true }).first().click();
  await ann.getByLabel("Anyone with the link").selectOption(role);
  await ann.getByRole("button", { name: "Done" }).click();
};

test("a document is private until it's shared with someone", async ({ browser }) => {
  const email = newEmail();
  const bob = await newPage(browser);
  await bob.goto(path);
  await expect(noAccess(bob)).toBeVisible();

  await share(email, "Can edit");
  await bob.reload();
  await expect(noAccess(bob)).toBeVisible();

  await logIn(bob, "Bob", email); // This leads back to the document
  await saved(bob);
  await typeAtStart(bob, "Our ");
  await expect(editor(ann)).toHaveText("Our Secret plan");
});

test("viewers can read along but not edit", async ({ browser }) => {
  await setLink("Can view");
  const guest = await open(browser, path);
  await expect(guest.getByText("View only")).toBeVisible();
  await expect(guest.getByRole("toolbar", { name: "Formatting" })).toBeHidden();
  await expect(editor(guest)).toHaveAttribute("contenteditable", "false");
  await expect(guest.getByLabel("Document title")).not.toBeEditable();

  await typeAtStart(ann, "Not so ");
  await expect(editor(guest)).toHaveText("Not so Secret plan");
  await guest.getByRole("button", { name: "Share" }).click();
  await expect(guest.getByText("Only the owner can change")).toBeVisible();
});

test("changes in access apply right away", async ({ browser }) => {
  await setLink("Can view");
  const guest = await open(browser, path);
  await expect(editor(guest)).toHaveAttribute("contenteditable", "false");

  await setLink("Can edit");
  await expect(editor(guest)).toHaveAttribute("contenteditable", "true");
  await typeAtStart(guest, "Hi! ");
  await expect(editor(ann)).toHaveText("Hi! Secret plan");

  await setLink("Can't open it, unless you added them above");
  await expect(guest.getByText("You no longer have access")).toBeVisible();
  await expect(editor(guest)).toHaveText("");
  await typeAtStart(ann, "Again: ");
  await ann.waitForTimeout(200);
  await expect(editor(guest)).toHaveText("");
  await expect(guest.locator("#save-error")).toBeHidden();
  await guest.reload();
  await expect(noAccess(guest)).toBeVisible();
});

test("people can be given another role or removed", async ({ browser }) => {
  const email = newEmail();
  await share(email, "Can edit");
  const bob = await newPage(browser);
  await logIn(bob, "Bob", email);
  await bob.goto(path);
  await saved(bob);

  await ann.getByRole("button", { name: "Share", exact: true }).first().click();
  await ann.getByLabel(`What ${email} can do`).selectOption("Can view");
  await expect(bob.getByText("View only")).toBeVisible();
  await ann.getByLabel(`What ${email} can do`).selectOption("Remove");
  await expect(bob.getByText("You no longer have access")).toBeVisible();
  await expect(ann.getByRole("dialog").getByRole("listitem")).toHaveCount(0);

  await bob.goto("/");
  await expect(bob.getByText("Documents and designs you open")).toBeVisible();
});

test("logging out closes your private documents", async () => {
  const otherTab = await ann.context().newPage();
  await otherTab.goto("/");
  await otherTab.getByRole("button", { name: "Log out" }).click();
  await expect(ann.getByText("You no longer have access")).toBeVisible();
  await expect(editor(ann)).toHaveText("");
});

test("the link can be copied", async () => {
  await ann.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await ann.getByRole("button", { name: "Share", exact: true }).first().click();
  await ann.getByRole("button", { name: "Copy link" }).click();
  await expect(ann.getByRole("button", { name: "Link copied" })).toBeVisible();
  expect(await ann.evaluate(() => navigator.clipboard.readText())).toBe(ann.url());
});
