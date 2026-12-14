import { chromium } from "playwright";
import { join } from "node:path";
import { tmpdir } from "node:os";
const browser = await chromium.launchPersistentContext(
  join(tmpdir(), "pi-wasmer-test-profile"),
  { channel: "chrome", headless: true },
);
try {
  const page = await browser.newPage();
  const failures = [];
  page.on("console", (m) => {
    if (/Failed to (load tools|execute shell command)/.test(m.text()))
      failures.push(m.text());
  });
  page.on("console", (m) => console.log(m.text().slice(0, 350)));
  page.on("pageerror", console.error);
  page.on("websocket", (s) => console.log("WS", s.url()));
  page.on("requestfailed", (r) =>
    console.log(r.url().split("?")[0].slice(0, 90), r.failure()),
  );
  await page.addInitScript(() => {
    window.calls = 0;
    window.showDirectoryPicker = async () => {
      if (!navigator.userActivation.isActive) throw Error("User gesture lost");
      if (++window.calls === 1)
        throw new DOMException("Cancelled", "AbortError");
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle("fixture", { create: true });
      await dir.removeEntry("after-mount.txt").catch((e) => {
        if (e.name !== "NotFoundError") throw e;
      });
      const write = await (
        await dir.getFileHandle("input.txt", { create: true })
      ).createWritable();
      await write.write("21");
      await write.close();
      window.importPaused = true;
      await window.importGate.promise;
      return dir;
    };
  });
  await page.goto("http://127.0.0.1:5173/");
  await page.locator(".loading-row").nth(5).waitFor();
  await page.screenshot({ path: join(tmpdir(), "pi-boot.png") });
  await page.evaluate(async () => {
    await (
      await import(document.querySelector('script[src*="/main.js"]').src)
    ).ready;
  });
  const field = page.locator(".chat-input-textarea").first();
  await page.evaluate(async () => {
    window.importGate = Promise.withResolvers();
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (typeof init?.body === "string" && init.body.includes('"type":"bash"'))
        window.bashSubmitted = true;
      return original(input, init);
    };
  });
  await field.waitFor({ timeout: 15000 });
  if (
    (await page.evaluate(() => window.calls)) !== 0 ||
    !(await field.getAttribute("placeholder")).includes("!mount")
  )
    throw Error("Expected optional mount");
  for (const n of [1, 2]) {
    await field.fill("!mount");
    await field.press("Enter");
    await page.waitForFunction((count) => window.calls === count, n, {
      timeout: 5000,
    });
  }
  await page.waitForFunction(() => window.importPaused);
  await field.fill("!cat input.txt > after-mount.txt");
  await field.press("Enter");
  await page.waitForFunction(() => window.bashSubmitted, null, {
    timeout: 10000,
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.importGate.resolve());
  if (failures.length) throw Error(failures.join("\n"));
  await page.waitForFunction(
    async () => {
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle("fixture");
      try {
        return (
          (await (
            await (await dir.getFileHandle("after-mount.txt")).getFile()
          ).text()) === "21"
        );
      } catch {
        return false;
      }
    },
    null,
    { timeout: 15000 },
  );
  await page
    .getByText("input.txt", { exact: true })
    .first()
    .waitFor({ timeout: 10000 });
  if ((await field.getAttribute("placeholder")).includes("!mount"))
    throw Error("Stale mount hint");
  await field.fill("!mount");
  await field.press("Enter");
  if ((await page.evaluate(() => window.calls)) !== 2)
    throw Error("Unexpected remount");
  await page.evaluate(async () => {
    const box = await (
      await import(document.querySelector('script[src*="/main.js"]').src)
    ).ready;
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("fixture");
    if (
      (
        await box
          .command(box.refs.bash, ["-c", "type mount"])
          .run({ check: false })
      ).exitCode === 0
    )
      throw Error("mount command collision");
    const local = await (await dir.getFileHandle("input.txt")).createWritable();
    await local.write("25");
    await local.close();
    const nested = await dir.getDirectoryHandle("nested", { create: true });
    const writer = await (
      await nested.getFileHandle("external.txt", { create: true })
    ).createWritable();
    await writer.write("external-update");
    await writer.close();
    const preview = await (
      await fetch("/api/files/workspace/nested/external.txt?type=read")
    ).json();
    if (preview.content !== "external-update")
      throw Error("Stale explorer read");
    const out = await box
      .command(box.refs.curl, ["-I", "--max-time", "15", "https://example.com"])
      .run({ check: false, timeoutMs: 25000 });
    console.log("curl", out.exitCode, out.stdout.text(), out.stderr.text());
    console.log("Pi RPC ready", await (await fetch("/api/models")).text());
    const result = await (
      await fetch("/api/agent/new", {
        method: "POST",
        body: JSON.stringify({
          type: "bash",
          command: `pwd; ls nested && cat nested/external.txt && python -c "print(int(open('input.txt').read())*2)" > answer.txt && node -e "console.log(require('fs').readFileSync('answer.txt','utf8'))"`,
        }),
      })
    ).json();
    console.log("RPC bash", JSON.stringify(result));
    if (
      out.exitCode !== 0 ||
      result.data?.exitCode !== 0 ||
      !result.data.output.includes("external.txt") ||
      !result.data.output.includes("external-update") ||
      !result.data.output.includes("50")
    )
      throw Error("Guest check failed");
    const answer = await (
      await (await dir.getFileHandle("answer.txt")).getFile()
    ).text();
    if (answer.trim() !== "50") throw Error("Write-back failed");
  });
  await page.waitForTimeout(5000);
  await page
    .locator("#root")
    .getByText("Pi Web", { exact: false })
    .first()
    .waitFor({ timeout: 8000 });
  await page.screenshot({ path: join(tmpdir(), "pi-wasmer-layout.png") });
  const tree = page.locator(".session-tree").first();
  await tree.waitFor({ state: "visible", timeout: 5000 });
  if (
    !(await tree.evaluate(
      (el) =>
        getComputedStyle(el).display === "flex" &&
        getComputedStyle(el).flexDirection === "column",
    ))
  )
    throw Error("Session sidebar styles missing");
  const chat = page.locator(".chat-content").first();
  if (
    !(await chat.evaluate(
      (el) =>
        getComputedStyle(el).flexDirection === "column" &&
        el.clientHeight > innerHeight * 0.75,
    ))
  )
    throw Error("Chat layout utilities missing");
  console.log((await page.locator("body").innerText()).slice(0, 600));
  if (failures.length) throw Error(failures.join("\n"));
} finally {
  await browser.close();
}
