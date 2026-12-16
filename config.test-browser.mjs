import { chromium } from "playwright";
import { quitStartupPi } from "./quit-startup-pi.mjs";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 400 },
  });
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto("http://127.0.0.1:5173/");
  const grid = page.locator(".term-grid");
  const wait = async (text) =>
    page.waitForFunction(
      (t) => document.querySelector(".term-grid")?.innerText.includes(t),
      text,
      { timeout: 180000 },
    );
  const settings = () =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const pi = await root.getDirectoryHandle("pi");
      const file = await pi.getFileHandle("settings.json");
      return JSON.parse(await (await file.getFile()).text());
    });
  await quitStartupPi(page);
  const before = await settings();
  await page.keyboard.type("pi config");
  await page.keyboard.press("Enter");
  await wait("Global Resources");
  const output = await grid.innerText();
  assert.match(output, /\/pi\/settings\.json/);
  assert.match(output, /Global Resources[^\n]*close/);
  assert.doesNotMatch(output, /^─{1,4}\s*$/m);
  console.log("Verified global path and header width");
  await page.keyboard.press("Tab");
  await wait("Project Local Resources");
  assert.match(await grid.innerText(), /\.pi\/settings\.json/);
  await page.keyboard.press("Tab");
  await wait("Global Resources");
  await page.keyboard.press("Space");
  await wait("[ ] codemode");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() =>
    document
      .querySelector(".term-grid")
      .innerText.trimEnd()
      .endsWith("/workspace $"),
  );
  const after = await settings();
  assert.notDeepEqual(after, before);
  assert.match(JSON.stringify(after), /codemode/);
  console.log("Verified change in /pi/settings.json");
} finally {
  await browser.close();
}
