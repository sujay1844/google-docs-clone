const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");

const people = (page) => page.locator("#people li");
const documents = (page) => page.locator("#documents li");
const newPage = async (browser) => (await browser.newContext()).newPage();

const logIn = async (page, name, email) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
};

test("the document list follows an account to another browser", async ({ browser }) => {
  const laptop = await newPage(browser);
  await laptop.goto(`/document/e2e-${randomUUID()}`);
  await expect(people(laptop)).toBeVisible();
  await laptop.getByLabel("Document title").fill("Before logging in");
  await laptop.getByLabel("Document title").press("Enter");
  const email = `${randomUUID()}@example.com`;
  await logIn(laptop, "Ann", email);
  await expect(documents(laptop)).toContainText(["Before logging in"]);

  const phone = await newPage(browser);
  await logIn(phone, "Ann", email);
  await expect(documents(phone)).toContainText(["Before logging in"]);

  await phone.getByRole("button", { name: "Log out" }).click();
  await expect(phone.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(documents(phone)).toHaveCount(0);
});

test("others see your account's name until you log out", async ({ browser }) => {
  const path = `/document/e2e-${randomUUID()}`;
  const ann = await newPage(browser);
  await logIn(ann, "Ann <b>Lee</b>", `${randomUUID()}@example.com`);
  await ann.goto(path);
  await expect(people(ann)).toHaveText("Ann <b>Lee</b> (you)");

  const guest = await newPage(browser);
  await guest.goto(path);
  await expect(people(guest).filter({ hasText: "Ann <b>Lee</b>" })).toBeVisible();

  const otherTab = await ann.context().newPage();
  await otherTab.goto("/");
  await otherTab.getByRole("button", { name: "Log out" }).click();
  await expect(people(guest).filter({ hasText: "Ann" })).toHaveCount(0);
  await expect(people(guest)).toHaveCount(2);

  await ann.locator(".ql-editor").click();
  await ann.keyboard.type("still editing");
  await expect(guest.locator(".ql-editor")).toContainText("still editing");
});

test("cancelling at Google brings you back", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Your documents" })).toBeVisible();
});
