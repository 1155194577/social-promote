import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { chromium } from "playwright";

const baseURL = new URL(process.env.BASE_URL || "http://localhost:8787").origin;
const headers = { Origin: baseURL };
const account = () => ({ email: `tutorial-${randomUUID()}@example.com`, password: randomUUID() });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const tutorial = (page) => page.getByRole("dialog");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const capture = async (page, name) => {
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name), animations: "disabled" });
};
async function signIn(page, credentials, signup = false) {
  await page.goto(signup ? "/signup" : "/login");
  await page.getByLabel("Email").fill(credentials.email);
  await page.getByLabel("Password").fill(credentials.password);
  await button(page, signup ? "Create my account" : "Sign in").click();
}
async function dismiss(page, name) {
  const save = page.waitForResponse((response) => response.url().endsWith("/api/auth/me/tutorial") && response.request().method() === "PUT");
  await button(page, name).click();
  assert.equal((await save).status(), 200);
  await tutorial(page).waitFor({ state: "hidden" });
}

try {
  const first = account();
  const page = await browser.newPage({ baseURL });
  assert.equal((await page.request.put("/api/auth/me/tutorial", { headers })).status(), 401);
  await signIn(page, first, true);
  await tutorial(page).getByRole("heading", { name: "Welcome to SocialPromote" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/onboarding");
  await capture(page, "tutorial-first-visit.png");
  await button(page, "Next").click();
  await tutorial(page).getByRole("heading", { name: "Create a campaign" }).waitFor();
  assert.equal(await page.locator("nav .tutorial-target").getAttribute("href"), "/campaigns");
  assert.equal(await tutorial(page).getByText("Workspace menu › Campaigns", { exact: true }).isVisible(), false);
  await capture(page, "tutorial-campaign-spotlight.png");
  await dismiss(page, "Skip");
  await page.reload();
  await button(page, "Tutorial").waitFor();
  assert.equal(await tutorial(page).count(), 0);
  await button(page, "Tutorial").click();
  await tutorial(page).getByText("Step 1 of 5").waitFor();
  await button(page, "Next").click();
  await button(page, "Back").click();
  await tutorial(page).getByText("Step 1 of 5").waitFor();
  await page.keyboard.press("Escape");
  await tutorial(page).waitFor({ state: "hidden" });
  console.log("✓ Signup auto-opens, steps spotlight navigation, Skip survives reload, and the header replays from step one");

  const freshBrowser = await browser.newPage({ baseURL, viewport: { width: 320, height: 720 }, isMobile: true, deviceScaleFactor: 1, hasTouch: true });
  await signIn(freshBrowser, first);
  await button(freshBrowser, "Tutorial").waitFor();
  assert.equal(await tutorial(freshBrowser).count(), 0);
  await button(freshBrowser, "Sign out").click();
  await freshBrowser.waitForURL("/");

  const second = account();
  const setup = await browser.newContext({ baseURL });
  assert.equal((await setup.request.post("/api/auth/signup", { headers, data: second })).status(), 201);
  await setup.close();
  await signIn(freshBrowser, second);
  await tutorial(freshBrowser).getByText("Step 1 of 5").waitFor();
  assert.ok(await freshBrowser.evaluate(() => matchMedia("(width: 320px)").matches));
  for (const [heading, section] of [
    ["Create a campaign", "Campaigns"], ["Connect your social accounts", "Connections"],
    ["Check your publishing queue", "Publishing queue"], ["See what gets traction", "Traction"],
  ]) {
    await button(freshBrowser, "Next").click();
    await tutorial(freshBrowser).getByRole("heading", { name: heading }).waitFor();
    const destination = tutorial(freshBrowser).getByText(`Workspace menu › ${section}`, { exact: true });
    await destination.waitFor();
    assert.ok(await destination.evaluate((label) =>
      label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight), `${section} is clipped`);
    if (section === "Connections") await capture(freshBrowser, "tutorial-mobile-navigation-320.png");
  }
  await dismiss(freshBrowser, "Done");
  await freshBrowser.reload();
  await button(freshBrowser, "Tutorial").waitFor();
  assert.equal(await tutorial(freshBrowser).count(), 0);
  await button(freshBrowser, "Tutorial").click();
  await tutorial(freshBrowser).waitFor();
  await button(freshBrowser, "Close tutorial").click();
  await tutorial(freshBrowser).waitFor({ state: "hidden" });
  console.log("✓ Dismissal follows the account into a fresh browser; a different account auto-opens on sign-in and Done survives reload");
  console.log("✓ At 320 CSS px, each workspace menu destination is visible without clipping or opening the sidebar");
} finally {
  await browser.close();
}
