import { chromium } from "playwright";
import { quitStartupPi } from "./quit-startup-pi.mjs";
import { mkdtempDisposable } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

await using profile = await mkdtempDisposable(join(tmpdir(), "pi-restart-"));
const origin = "http://127.0.0.1:5173/";
async function visit(verify) {
  const context = await chromium.launchPersistentContext(profile.path, {
    channel: "chrome",
    headless: true,
  });
  try {
    const page = await context.newPage();
    const workerErrors = [];
    page.on("console", (msg) => {
      if (msg.text().includes("[wasmer-sdk-worker-error]")) {
        workerErrors.push(msg.text());
        console.error(msg.text().slice(0, 400));
      }
    });
    page.on("pageerror", (e) => console.error(e.message));
    await page.goto(origin);
    await page.evaluate(async () => {
      const box = await (
        await import(document.querySelector('script[src*="/main.js"]').src)
      ).ready;
      window.shell = async (script) => {
        const out = await box
          .command(box.refs.bash, ["-c", script], { cwd: "/workspace" })
          .run({ timeoutMs: 180000, check: false });
        if (out.exitCode) throw Error(out.stderr.text() || out.stdout.text());
        return out.stdout.text();
      };
    });
    await quitStartupPi(page);
    await verify(page);
    assert.deepEqual(workerErrors, []);
  } finally {
    await context.close();
  }
}
async function waitForText(page, text) {
  await page.waitForFunction(
    (t) => document.querySelector(".term-grid")?.innerText.includes(t),
    text,
    { timeout: 180000 },
  );
}
async function send(page, command, expected) {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await waitForText(page, expected);
  console.log("OK", command);
}
await visit(async (page) => {
  await page.evaluate(() =>
    window.shell(
      'test "$PI_CODING_AGENT_DIR" = /pi && test "$HOME" = /pi/home && echo saved > "$HOME/marker" && echo temporary > /workspace/marker',
    ),
  );
  // An unpinned package exercises the TUI startup update regression.
  await send(
    page,
    "pi install npm:pi-provider-kimi-code",
    "Installed npm:pi-provider-kimi-code",
  );
  await page.waitForFunction(() =>
    document
      .querySelector(".term-grid")
      .innerText.trimEnd()
      .endsWith("/workspace $"),
  );
});
await visit(async (page) => {
  const list = await page.evaluate(() =>
    window.shell(
      "test ! -e /workspace/marker && test -s /pi/settings.json && cat /pi/home/marker && pi list",
    ),
  );
  assert.match(list, /saved/);
  assert.ok(list.includes("/pi/npm/node_modules/pi-provider-kimi-code"));
  await send(page, "pi", "pi-provider-kimi-code");
  await send(page, "!echo $((123*456))", "56088");
  await page.evaluate(() => window.shell("pi list"));
  await send(page, "!echo $((789*123))", "97047");
});
