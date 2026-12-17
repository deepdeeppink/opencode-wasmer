import { chromium } from "playwright";
import assert from "node:assert/strict";
import { rootCertificates } from "node:tls";
import { X509Certificate } from "node:crypto";
const ca = rootCertificates.find(
  (p) => Date.parse(new X509Certificate(p).validTo) > Date.now(),
);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  const origin = process.env.OC_TEST_URL || "http://127.0.0.1:5173/";
  let pkg = {
    version: 1,
    title: "Корпоративный OpenCode",
    login: "fc\\fedorovda",
    config: { model: "first" },
    ca,
  };
  await page.route("**/bootstrap.json", (route) =>
    route.fulfill({
      json: pkg,
      headers: { "X-OC-Profile": encodeURIComponent(pkg.login) },
    }),
  );
  await page.route("**/sdk/guest.cjs", (route) =>
    route.fulfill({
      body:
        "(" +
        function guest() {
          const fs = require("node:fs");
          const dir = process.env.HOME;
          const path = dir + "/.config/opencode/opencode.json";
          const config = JSON.parse(fs.readFileSync(path, "utf8"));
          const ca = process.env.NODE_EXTRA_CA_CERTS;
          console.error(
            JSON.stringify([
              dir,
              config.model,
              fs.readdirSync("/home").filter((n) => n !== "." && n !== ".."),
              fs.existsSync(
                dir === "/home/user" ? "/home/fedorovda" : "/home/user",
              ),
              !!ca && fs.readFileSync(ca, "utf8").includes("BEGIN CERTIFICATE"),
            ]),
          );
          fs.writeFileSync(path, JSON.stringify({ model: "custom" }));
        }.toString() +
        ")()",
    }),
  );
  async function check(model, expectCA, query = "") {
    await page.goto(new URL(query || origin, origin).href);
    await page.locator("#retry-button").waitFor({ timeout: 90000 });
    assert.equal(await page.title(), pkg.title);
    if (query.endsWith("=true"))
      assert.equal(new URL(page.url()).search, "?keep=1");
    const result = await page.locator("#boot-detail").innerText();
    const user = pkg.login.split("\\").at(-1);
    assert.ok(
      result.includes(
        JSON.stringify(["/home/" + user, model, [user], false, expectCA]),
      ),
      result,
    );
    await page.waitForFunction(async () => {
      const data = localStorage.getItem("oc:home:" + window.ocProfile);
      if (!data) return false;
      const stream = new Blob([Uint8Array.fromBase64(data)])
        .stream()
        .pipeThrough(new DecompressionStream("gzip"));
      const files = JSON.parse(await new Response(stream).text());
      return files.some(
        ([path, b]) =>
          path.endsWith("opencode.json") && atob(b).includes("custom"),
      );
    });
    console.log(pkg.login, model, expectCA);
  }
  await check("first", true);
  pkg = { ...pkg, login: "user", config: { model: "separate" }, ca: "" };
  await check("separate", false);
  pkg = { ...pkg, login: "fc\\fedorovda" };
  await check("custom", false);
  // Delete only the isolated test profile in a new disposable browser context.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await (
      await root.getDirectoryHandle("profiles")
    ).removeEntry(window.ocProfile, { recursive: true });
  });
  pkg = {
    ...pkg,
    login: "other\\fedorovda",
    config: { model: "other" },
    ca: "",
  };
  await check("other", false);
  pkg = { ...pkg, login: "fc\\fedorovda", config: { model: "new-default" } };
  await check("custom", false, "?update_configuration=false");
  for (const name of ["update_configuration", "update_configuraion"])
    await check("new-default", false, "?keep=1&" + name + "=true");
} finally {
  await browser.close();
}
