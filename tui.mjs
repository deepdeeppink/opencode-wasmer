import { chromium } from "playwright";
import { quitStartupPi } from "./quit-startup-pi.mjs";
const browser = await chromium.launchPersistentContext("", {
  channel: "chrome",
  headless: true,
});
try {
  const page = await browser.newPage();
  const compatible = process.argv.includes("--openai-compatible");
  if (compatible) {
    // Seed this disposable profile before the app starts. No model request.
    await page.route("**/seed.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html>",
      }),
    );
    await page.goto("http://127.0.0.1:5173/seed.html");
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const pi = await root.getDirectoryHandle("pi", { create: true });
      const file = await pi.getFileHandle("models.json", { create: true });
      const writer = await file.createWritable();
      await writer.write(
        JSON.stringify({
          providers: {
            fixture: {
              api: "openai-completions",
              baseUrl: "https://example.invalid/v1",
              apiKey: "test-only",
              models: [{ id: "fixture-chat" }],
            },
          },
        }),
      );
      await writer.close();
    });
  }
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      if (!navigator.userActivation.isActive) throw Error("No activation");
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle("tui-fixture", { create: true });
      const writer = await (
        await dir.getFileHandle("mounted.txt", { create: true })
      ).createWritable();
      await writer.write("tui-mount-ok");
      await writer.close();
      return dir;
    };
  });
  page.on("console", (m) => console.log(m.text().slice(0, 350)));
  page.on("pageerror", (e) => console.log(e.message));
  await page.goto("http://127.0.0.1:5173/");
  const screen = async () =>
    (await page.locator(".term-grid").innerText())
      .replace(/[─━ ]{3,}/g, " ")
      .replace(/\s*\n\s*/g, "\n");
  const wait = async (text) => {
    try {
      await page.waitForFunction(
        (t) => document.querySelector(".term-grid")?.innerText.includes(t),
        text,
        { timeout: 120000 },
      );
    } catch (e) {
      console.log((await screen()).slice(-1600));
      throw e;
    }
  };

  const send = async (command, expected) => {
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
    await wait(expected);
    console.log("OK", command);
  };
  await wait("mount   Подключить папку к /workspace");
  await quitStartupPi(page);
  console.log("Bash ready", (await screen()).slice(-120));
  const rows = () => page.locator(".term-grid > div:first-child > div").count();
  const initialRows = await rows();
  await send("export MARK=123; echo $((MARK*2))", "246");
  await page.keyboard.type("echo 42");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText("Привет");
  await page.keyboard.press("Enter");
  await wait("4Привет2");
  await page.keyboard.type("clear");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => {
    const text = document.querySelector(".term-grid").innerText;
    return (
      !text.includes("246") &&
      !text.includes("Hints:") &&
      text.trimEnd().endsWith("/workspace $")
    );
  });
  await page.setViewportSize({ width: 980, height: 690 });
  await page.waitForFunction(
    (n) => document.querySelectorAll(".term-grid > div:first-child > div").length !== n,
    initialRows,
  );
  console.log("Rows", initialRows, await rows());
  if (!process.argv.includes("--mount-in-pi"))
    await send("mount", "tui-fixture");
  await send("pi list", "No packages installed.");
  await page.waitForTimeout(1000);
  await send("pi", "v1.10.0");
  if (compatible) await wait("fixture-chat");
  if (process.argv.includes("--mount-in-pi"))
    await send("!mount", "tui-fixture");
  await page.waitForTimeout(1500);
  await send("!cat mounted.txt", "tui-mount-ok");
  await page.waitForFunction(
    () =>
      !document.querySelector(".term-grid").innerText.includes("Running..."),
  );
  await page.waitForTimeout(2000);
  await page.keyboard.type("/quit", { delay: 100 });
  await wait("/quit");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () =>
      document
        .querySelector(".term-grid")
        .innerText.trimEnd()
        .endsWith("/workspace $"),
    null,
    { timeout: 60000 },
  );
  await send("echo $((MARK*3))", "369");
  await send("exit", "Press Enter to restart Bash.");
  await page.keyboard.press("Enter");
  await quitStartupPi(page);
  console.log((await screen()).slice(-800));
} finally {
  await browser.close();
}
