const { test, expect } = require("@playwright/test");
const { randomUUID } = require("crypto");

const PASSWORD = "correct horse battery";
const people = (page) => page.locator("#people li");
const documents = (page) => page.locator("#documents li");
const newPage = async (browser) => (await browser.newContext()).newPage();

const signUp = async (page, name) => {
  const email = `${randomUUID()}@example.com`;
  await page.goto("/");
  await page.getByRole("link", { name: "Sign up" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  return email;
};

const logIn = async (page, email, password) => {
  await page.goto("/log-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
};

test("the document list follows an account to another browser", async ({ browser }) => {
  const laptop = await newPage(browser);
  await laptop.goto(`/document/e2e-${randomUUID()}`);
  await expect(people(laptop)).toBeVisible();
  await laptop.getByLabel("Document title").fill("Before signing up");
  await laptop.getByLabel("Document title").press("Enter");
  const email = await signUp(laptop, "Ann");
  await expect(documents(laptop)).toContainText(["Before signing up"]);

  const phone = await newPage(browser);
  await logIn(phone, email, "not the password");
  await expect(phone.getByRole("alert")).toHaveText("Wrong email or password");
  await expect(phone.getByLabel("Email")).toHaveValue(email);
  await logIn(phone, email, PASSWORD);
  await expect(documents(phone)).toContainText(["Before signing up"]);

  await phone.getByRole("button", { name: "Log out" }).click();
  await expect(phone.getByRole("link", { name: "Log in" })).toBeVisible();
  await expect(documents(phone)).toHaveCount(0);
});

test("others see your account's name until you log out", async ({ browser }) => {
  const path = `/document/e2e-${randomUUID()}`;
  const ann = await newPage(browser);
  await signUp(ann, "Ann <b>Lee</b>");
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
