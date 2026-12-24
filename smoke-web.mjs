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
  args: domainTest
    ? [
        "--host-resolver-rules=MAP opencode.test 127.0.0.1",
        "--no-proxy-server",
        "--unsafely-treat-insecure-origin-as-secure=" + target.origin,
      ]
    : [],
});
try {
  const page = await browser.newPage({ locale: "ru-RU" });
  page.on("pageerror", (e) => console.error(e.message.slice(0, 400)));
  // Stand in for the native picker with an isolated OPFS directory.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async (options) => {
      window.pickerId = options.id;
      window.picked = true;
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle("demo", { create: true });
      const file = await dir.getFileHandle("example.txt", { create: true });
      const writer = await file.createWritable();
      await writer.write("workspace contents");
      await writer.close();
      return dir;
    };
  });
  // Inject a test-only probe into this browser's Wasmer process. The only
  // directory granted by this test is the isolated OPFS demo above.
  await page.route("**/bootstrap.json", async (route) => {
    const response = await route.fetch({
      url: new URL("/bootstrap.json", process.env.OC_TEST_URL || target).href,
    });
    if (route.request().method() !== "GET") return route.fulfill({ response });
    const bootstrap = await response.json();
    bootstrap.env = { API_KEY: "test-wasm-key" };
    bootstrap.rules =
      "# Пример правил\n\n**Важно**\n\n<script>alert(1)</script>\n\n![test](https://example.invalid/img) [test](javascript:alert(1))";
    bootstrap.config.provider = {
      internaltest: {
        name: "Internal Test",
        npm: "@ai-sdk/openai-compatible",
        env: ["API_KEY"],
        options: { baseURL: "https://example.invalid/v1" },
        models: { "local-test": { name: "Local Test" } },
      },
    };
    await route.fulfill({ response, json: bootstrap });
  });
  await page.route("**/sdk/guest.cjs", async (route) => {
    const response = await route.fetch({
      url: new URL("/sdk/guest.cjs", process.env.OC_TEST_URL || target).href,
    });
    const prefix =
      "(" +
      function probe() {
        const fs = require("node:fs");
        if (process.env.API_KEY !== "test-wasm-key")
          throw Error("Missing guest key");
        const config = fs.readFileSync(
          process.env.HOME + "/.config/opencode/opencode.json",
          "utf8",
        );
        if (config.includes("test-wasm-key"))
          throw Error("Key saved to configuration");
        const timer = setInterval(() => {
          if (!fs.existsSync("/workspace/start-probe")) return;
          clearInterval(timer);
          if (!fs.readdirSync("/workspace").includes("example.txt"))
            throw Error("Missing mounted file");
          fs.writeFileSync("/workspace/remove-me.txt", "test", { flag: "wx" });
          require("node:child_process").exec(
            "ls /workspace && rm /workspace/remove-me.txt",
            { shell: "/bin/bash", timeout: 10000 },
            (error, out) => {
              if (error || !out.includes("example.txt"))
                throw error || Error("Shell cannot see workspace");
              fs.writeFileSync("/workspace/probe-done", "ok", { flag: "wx" });
            },
          );
        }, 500);
      }.toString() +
      ")();\n";
    await route.fulfill({ response, body: prefix + (await response.text()) });
  });
  await page.goto(target.href);
  await page.waitForSelector("iframe,#retry-button:not([hidden])", {
    timeout: 120000,
  });
  if (!(await page.locator("iframe").count()))
    throw Error(await page.locator("#boot-detail").innerText());
  async function dismissRules() {
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Пример правил" }).waitFor();
    assert.equal(await dialog.locator("strong").innerText(), "Важно");
    assert.equal(await dialog.locator("script,img,a").count(), 0);
    await dialog.getByRole("button", { name: "Понятно" }).click();
    await page.waitForFunction(
      () => localStorage.getItem("oc:rules:" + window.ocProfile) === "1",
    );
    assert.equal(await page.locator("dialog").count(), 0);
  }
  await dismissRules();
  assert.equal((await page.locator("iframe").boundingBox()).y, 0);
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
  await page.evaluate(async () => {
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("demo");
    await dir.getFileHandle("start-probe", { create: true });
  });
  await page.waitForFunction(async () => {
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("demo");
    const names = await Array.fromAsync(dir.keys());
    return (
      names.includes("probe-done") &&
      !names.includes("remove-me.txt") &&
      names.includes("example.txt")
    );
  });
  await page.waitForTimeout(6000);
  const models = await page.evaluate(async () => {
    const res = await window.guestFetch(
      new Request(
        location.origin + "/api/model?location%5Bdirectory%5D=%2Fworkspace",
        { signal: AbortSignal.timeout(15000) },
      ),
    );
    return res.text();
  });
  assert.deepEqual(
    JSON.parse(models).data.map((m) => [m.providerID, m.id]),
    [["internaltest", "local-test"]],
  );
  const connected = await page.evaluate(async () => {
    const url = new URL("/api/integration", location.origin);
    url.searchParams.set("location[directory]", "/workspace");
    const res = await window.guestFetch(
      new Request(url, { signal: AbortSignal.timeout(15000) }),
    );
    const { data } = await res.json();
    return data
      .find((entry) => entry.id === "internaltest")
      ?.connections.some((c) => c.type === "env" && c.name === "API_KEY");
  });
  assert.equal(connected, true, "SDK did not connect via API_KEY");
  console.log(
    "Configured model via API_KEY, Bash deletion and server responsiveness verified",
  );
  const files = await page.evaluate(async () => {
    const get = async (path) => {
      const url = new URL("/api/fs/" + path, location.origin);
      url.searchParams.set("location[directory]", "/workspace");
      const res = await window.guestFetch(
        new Request(url, { signal: AbortSignal.timeout(10000) }),
      );
      const body = await res.text();
      if (!res.ok) throw Error(res.status + " " + body.slice(0, 300));
      return body;
    };
    return {
      list: JSON.parse(await get("list?path=.")),
      content: await get("read/example.txt"),
      find: JSON.parse(await get("find?query=example")),
    };
  });

  assert.ok(files.list.data.some((entry) => entry.path === "example.txt"));
  assert.equal(files.content, "workspace contents");
  assert.equal(files.find.data[0].path, "example.txt");
  await frame.getByText("Новая сессия", { exact: true }).last().click();
  await frame.locator('[contenteditable="true"]').first().click();
  await page.keyboard.type("@example", { delay: 80 });
  await frame.getByText("example.txt", { exact: true }).first().waitFor();
  await page.waitForFunction(
    async () => {
      const sw = await navigator.serviceWorker.getRegistration("/opencode/");
      return sw?.active?.state === "activated";
    },
    undefined,
    { timeout: 60000 },
  );
  console.log("File listing, read, @mention and service worker verified");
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
  await dismissRules();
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
  await page.reload();
  await page.locator("iframe").waitFor({ timeout: 120000 });
  assert.equal(await page.locator("dialog").count(), 0);
  await page.goto(new URL("/?keep=1&reset=true#section", target).href);
  await page.locator("iframe").waitFor({ timeout: 120000 });
  await dismissRules();
  assert.equal(page.url(), new URL("/?keep=1#section", target).href);
  console.log("Rules, reload and reset verified");
} finally {
  await browser.close();
}
