import { chromium } from "playwright";
import { quitStartupPi } from "./quit-startup-pi.mjs";
import { createGateway } from "./wisp/server.mjs";
import { policy } from "./wisp/access.mjs";
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import assert from "node:assert/strict";
const root = resolve("dist-offline");
const wispTest = process.argv.includes("--wisp");
if (wispTest && process.env.TEST_ORIGIN)
  throw Error("--wisp uses a local test server");
const target = createServer((req, res) => res.end("WISP_OK_824\n"));
if (wispTest) await new Promise((ok) => target.listen(0, "127.0.0.1", ok));
const server = createServer((req, res) => {
  if (wispTest && req.url === "/sdk/network.json")
    return res.end(JSON.stringify({ wispOrigin }));
  const path = resolve(
    root,
    "." + (req.url === "/" ? "/index.html" : req.url.split("?")[0]),
  );
  const types = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".wasm": "application/wasm",
    ".json": "application/json",
  };
  if (
    !path.startsWith(root + sep) ||
    !statSync(path, { throwIfNoEntry: false })?.isFile()
  ) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[extname(path)] || "application/octet-stream",
    "Content-Length": statSync(path).size,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });
  createReadStream(path).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin =
  process.env.TEST_ORIGIN || "http://127.0.0.1:" + server.address().port;
const gateway =
  wispTest &&
  createGateway(
    policy(
      {
        allow: [{ host: "model.test", ports: [target.address().port] }],
        deny: [],
      },
      async () => [{ address: "127.0.0.1", family: 4 }],
    ),
    origin,
  );

if (gateway) await new Promise((ok) => gateway.listen(0, "127.0.0.1", ok));
const wispOrigin = gateway && "http://127.0.0.1:" + gateway.address().port;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const blocked = new Set(),
    files = new Set();
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === wispOrigin && url.pathname === "/wisp/dns") {
      // WASIX reserves loopback for the guest. The synthetic address maps
      // back to model.test on WISP CONNECT. The test target stays local.
      const response = await route.fetch();
      return route.fulfill({
        response,
        body: (await response.text()).replace("127.0.0.1", "192.0.2.42"),
      });
    }
    if (url.origin !== origin) {
      blocked.add(url.origin);
      return route.abort();
    }
    if (url.pathname.endsWith(".webc")) files.add(url.pathname);
    return route.continue();
  });
  if (!gateway)
    await ctx.routeWebSocket("**/*", (ws) => {
      blocked.add(new URL(ws.url()).origin);
      ws.close();
    });
  const page = await ctx.newPage();
  console.log("Chrome", browser.version());
  await page.addInitScript(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    window.cliWrites = 0;
    FileSystemFileHandle.prototype.createWritable = function (...args) {
      if (this.name === "cli.js" && ++window.cliWrites === 1)
        throw new DOMException("Stale state", "InvalidStateError");
      return open.apply(this, args);
    };
    let pick = 0;
    window.showDirectoryPicker = async ({ mode }) => {
      if (!navigator.userActivation.isActive || mode !== "read")
        throw Error("Invalid picker invocation");
      if (++pick === 1)
        return {
          queryPermission: async () => "prompt",
          requestPermission: async () => {
            throw new DOMException("Test blocked", "AbortError");
          },
        };
      if (pick === 3) throw new DOMException("Test cancelled", "AbortError");
      return (await navigator.storage.getDirectory()).getDirectoryHandle(
        pick === 2
          ? "test-folder"
          : pick === 4
            ? "second-project"
            : "third-project",
        { create: true },
      );
    };
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 440)));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 270));
  });
  await page.goto(origin);
  const wait = async (t) =>
    page.waitForFunction(
      (t) =>
        document.querySelector(".term-grid")?.innerText.includes(t) ||
        document.querySelector("#retry-button")?.hidden === false,
      t,
      { timeout: 120000 },
    );
  const send = async (cmd, expected) => {
    await page.keyboard.type(cmd);
    await page.keyboard.press("Enter");
    await wait(expected);
    console.log("OK", cmd);
  };
  await wait("Wake up, Neo...");
  await wait("Follow the white rabbit...");
  const firstRows = page.locator(".term-grid > div:first-child > div");
  assert.ok((await firstRows.nth(0).innerText()).startsWith("Wake up, Neo..."));
  assert.ok(
    (await firstRows.nth(1).innerText()).startsWith(
      "Follow the white rabbit...",
    ),
  );
  assert.equal(
    await firstRows
      .first()
      .locator("span")
      .first()
      .evaluate((el) => getComputedStyle(el).color),
    "rgb(110, 230, 255)",
  );
  assert.equal(
    await page
      .locator(".term-grid")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(0, 0, 0)",
  );
  await wait("mount   Подключить папку к /workspace");
  await wait("загрузки...");
  for (const i of [0, 1, 2]) {
    assert.equal(
      await firstRows
        .nth(i)
        .locator("span")
        .first()
        .evaluate((el) => getComputedStyle(el).color),
      i === 0 ? "rgb(110, 230, 255)" : "rgb(237, 235, 237)",
    );
  }
  const hints = await page.locator(".term-grid").innerText();
  assert.match(hints, /Hints:/);
  assert.doesNotMatch(hints, /Wake up|white rabbit|v1\.10\.0/);
  await quitStartupPi(page);
  console.log(
    "Startup timings (ms)",
    await page.evaluate(() =>
      performance
        .getEntriesByType("mark")
        .filter((m) =>
          ["intro-start", "pi-spawn", "intro-end"].includes(m.name),
        )
        .map((m) => [m.name, Math.round(m.startTime)]),
    ),
  );
  console.log("WebCs", files.size, "blocked", Array.from(blocked));
  assert.ok(
    (await page.locator("body").innerText()).includes("/workspace $"),
    (await page.locator("body").innerText()).slice(-800),
  );
  assert.equal(await page.evaluate(() => window.cliWrites), 2);
  await send("echo 'export RC_MARK=173' > ~/.bashrc && echo $((7*89))", "623");
  async function reboot(command) {
    await page.keyboard.type(command, { delay: 80 });
    await Promise.all([
      page.waitForEvent(
        "framenavigated",
        (frame) => frame === page.mainFrame(),
      ),
      page.keyboard.press("Enter"),
    ]);
    await page.waitForLoadState();
    console.log("OK", command);
  }
  await reboot("reboot");
  await wait("Wake up");
  await page.keyboard.press("Enter");
  await wait("/workspace $");
  await send("echo $((RC_MARK*3))", "519");
  if (gateway)
    await send(
      "curl -sS http://model.test:" + target.address().port + "/",
      "WISP_OK_824",
    );
  assert.equal(await page.evaluate(() => window.cliWrites), 0);
  assert.ok(
    await page.evaluate(
      () =>
        getComputedStyle(
          document.querySelector(".term-grid"),
        ).fontFamily.includes("OpenMono") &&
        document.fonts.check('16px "OpenMono"', "0Я"),
    ),
  );
  const rows = page.locator(".term-grid > div:first-child > div");
  const initialRows = await rows.count();
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.waitForFunction(
    (n) =>
      document.querySelectorAll(".term-grid > div:first-child > div").length >
      n,
    initialRows,
  );
  await page.keyboard.type("echo 12x");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText("Привет");
  await page.keyboard.press("Enter");
  await wait("12Привет");
  await send("mount", "Folder write access: AbortError");
  await send("mount", "test-folder");
  await send("echo $((113*3)) > result && cat result", "339");
  assert.equal(
    await page.evaluate(async () => {
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle("test-folder");
      return (await (await dir.getFileHandle("result")).getFile()).text();
    }),
    "339\n",
  );
  await send("mount", "Test cancelled");
  await send("echo $(( $(cat result) + 10 ))", "349");
  await send("mkdir nested && cd nested && mount", "second-project");
  await send(
    'test "$PWD" = /workspace && test ! -e result && echo $((117*4)) > result && cat result',
    "468",
  );
  assert.deepEqual(
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      return Promise.all(
        ["test-folder", "second-project"].map(async (name) => {
          const dir = await root.getDirectoryHandle(name);
          return (await (await dir.getFileHandle("result")).getFile()).text();
        }),
      );
    }),
    ["339\n", "468\n"],
  );
  await send("python -c 'print(12*17)'", "204");
  await page.waitForFunction(() =>
    document
      .querySelector(".term-grid")
      .innerText.trimEnd()
      .endsWith("/workspace $"),
  );
  await send("python", ">>>");
  for (const [key, prefix, result] of [
    ["Backspace", "11+23", 38],
    ["Control+Backspace", "12+23", 39],
  ]) {
    await page.keyboard.type(prefix);
    await page.keyboard.press(key);
    await send("7", ">>> " + prefix.slice(0, -1) + "7");
    await page.waitForFunction(
      (n) =>
        document
          .querySelector(".term-grid")
          .innerText.trimEnd()
          .replace(/\s+/g, " ")
          .endsWith(n + " >>>"),
      result,
      { timeout: 10000 },
    );
    console.log("OK Python", key, result);
  }
  await page.keyboard.type("exit()");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    document
      .querySelector(".term-grid")
      .innerText.trimEnd()
      .endsWith("/workspace $"),
  );
  await send("node -p '19*23'", "437");
  await page.waitForFunction(() =>
    document
      .querySelector(".term-grid")
      .innerText.trimEnd()
      .endsWith("/workspace $"),
  );
  await send("pi", "v1.10.0");
  await send("!mount", "third-project");
  await send("!test ! -e result && echo $((319*2))", "638");
  await page.keyboard.type("/quit", { delay: 100 });
  await wait("/quit");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    document
      .querySelector(".term-grid")
      .innerText.trimEnd()
      .endsWith("/workspace $"),
  );
  await send("echo $((101*5))", "505");
  // The previous Pi banner remains in Bash scrollback. Wait for a fresh one.
  await page.keyboard.type("clear");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () =>
      document.querySelector(".term-grid").innerText.trim() === "/workspace $",
  );
  await send("pi", "v1.10.0");
  await reboot("!reboot");
  await wait("/workspace $");
  await send("test ! -e result && echo $((RC_MARK*4))", "692");
  assert.equal(files.size, 10);
  assert.deepEqual(errors, []);
  // Windows antivirus may inject its own script into loopback HTML. It is
  // blocked too, but is unrelated to the application's package requests.
  assert.deepEqual(
    [...blocked].filter(
      (url) => url !== "http://gc.kis.v2.scr.kaspersky-labs.com",
    ),
    [],
  );
} finally {
  await browser.close();
  server.close();
  if (gateway) {
    gateway.close();
    target.close();
  }
}
