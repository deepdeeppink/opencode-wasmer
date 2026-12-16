import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ locale: "ru-RU" });
  page.on("pageerror", (e) => console.error(e.message.slice(0, 400)));
  // Stand in for the native picker with an isolated OPFS directory.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      window.picked = true;
      return (await navigator.storage.getDirectory()).getDirectoryHandle(
        "demo",
        { create: true },
      );
    };
  });
  await page.goto(process.env.OC_TEST_URL || "http://127.0.0.1:5174/");
  await page.waitForSelector("iframe,#retry-button:not([hidden])", {
    timeout: 120000,
  });
  if (!(await page.locator("iframe").count()))
    throw Error(await page.locator("#boot-detail").innerText());
  const frame = page.frameLocator("iframe");
  const info = await page.evaluate(async () => {
    const r = await window.guestFetch(
      new Request(location.origin + "/api/info"),
    );
    if (!r.ok) throw Error(String(r.status));
    return r.json();
  });
  assert.equal(info.hostname, "wasmer.sh");
  await frame
    .getByText("Добавить проект", { exact: true })
    .first()
    .click({ timeout: 60000 });
  await frame
    .getByText("workspace", { exact: true })
    .first()
    .waitFor({ timeout: 120000 });
  assert.equal(await page.evaluate(() => window.picked), true);
  const size = await page.evaluate(async () => {
    const storage = await navigator.storage.getDirectory();
    const root = await (
      await storage.getDirectoryHandle("profiles")
    ).getDirectoryHandle(window.ocProfile);
    const home = await (
      await root.getDirectoryHandle("home")
    ).getDirectoryHandle(
      decodeURIComponent(window.ocProfile).split("\\").at(-1),
    );
    return (await (await home.getFileHandle("opencode.sqlite")).getFile()).size;
  });
  assert.ok(size > 0);
  console.log(
    "OpenCode ready",
    info.hostname,
    "/workspace",
    size,
    "SQLite bytes",
  );
} finally {
  await browser.close();
}
