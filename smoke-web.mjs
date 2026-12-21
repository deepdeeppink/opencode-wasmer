import { chromium } from "playwright";
import assert from "node:assert/strict";
const target = new URL(process.env.OC_TEST_URL || "http://127.0.0.1:5173/");
const domainTest = process.env.OC_TEST_DOMAIN === "1";
if (domainTest) {
  assert.equal(target.hostname, "127.0.0.1");
  target.hostname = "opencode.test";
}
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: domainTest ? [
    "--host-resolver-rules=MAP opencode.test 127.0.0.1",
    "--no-proxy-server",
    "--unsafely-treat-insecure-origin-as-secure=" + target.origin,
  ] : [],
});
try {
  const page = await browser.newPage({ locale: "ru-RU" });
  page.on("pageerror", (e) => console.error(e.message.slice(0, 400)));
  // Stand in for the native picker with an isolated OPFS directory.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async (options) => {
      window.pickerId = options.id;
      window.picked = true;
      return (await navigator.storage.getDirectory()).getDirectoryHandle(
        "demo",
        { create: true },
      );
    };
  });
  await page.goto(target.href);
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
  assert.match(await page.evaluate(() => window.pickerId), /^[0-9a-f]{32}$/);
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
  // A second authenticated login must invalidate this tab's live project.
  const previous = await page.evaluate(() => window.ocProfile);
  const next = previous === "test-second" ? "test-third" : "test-second";
  await page.setExtraHTTPHeaders({ "Remote-User": next });
  await page.evaluate(() => {
    new BroadcastChannel("oc:account").postMessage("check");
  });
  await page.waitForFunction((login) => window.ocProfile === login, next);
  await page.waitForSelector("iframe,#retry-button:not([hidden])", {
    timeout: 150000,
  });
  if (!(await page.locator("iframe").count()))
    throw Error(await page.locator("#boot-detail").innerText());
  const second = page.frames().find((frame) => frame !== page.mainFrame());
  await second
    .getByText("Добавить проект", { exact: true })
    .first()
    .waitFor({ timeout: 60000 });
  assert.equal(await second.getByText("workspace", { exact: true }).count(), 0);
  assert.deepEqual(
    await second.evaluate(async () =>
      Array.fromAsync((await navigator.storage.getDirectory()).keys()),
    ),
    [next],
  );
  console.log("New login has a private home and no previous project");
} finally {
  await browser.close();
}
