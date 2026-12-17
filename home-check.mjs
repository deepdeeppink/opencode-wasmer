import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const profile = await mkdtemp(join(tmpdir(), "oc-home-check-"));
const marker = randomUUID();
const url = process.env.OC_TEST_URL || "http://127.0.0.1:5173/";
try {
  for (const first of [true, false]) {
    const browser = await chromium.launchPersistentContext(profile, {
      channel: "chrome",
      headless: true,
    });
    try {
      const page = browser.pages()[0];
      // Only replace the guest entry point. Use the actual bootstrap and Wasmer mounts.
      await page.route("**/sdk/guest.cjs", (route) =>
        route.fulfill({
          body:
            "(" +
            function probe(first, marker) {
              const fs = require("node:fs");
              const dir = "/home/user";
              const config = dir + "/.config/opencode/opencode.json";
              const file = dir + "/persistence-test.txt";
              const settings = JSON.parse(fs.readFileSync(config, "utf8"));
              if (first) fs.writeFileSync(file, marker);
              console.error(
                JSON.stringify([
                  process.env.HOME,
                  fs.readdirSync("/home").includes("user"),
                  settings.username,
                  fs.readFileSync(file, "utf8"),
                ]),
              );
            }.toString() +
            ")(" +
            first +
            "," +
            JSON.stringify(marker) +
            ")",
        }),
      );
      await page.goto(url);
      await page.locator("#retry-button").waitFor({ timeout: 90000 });
      const result = await page.locator("#boot-detail").innerText();
      assert.ok(
        result.includes(JSON.stringify(["/home/user", true, "user", marker])),
        result,
      );
      console.log(
        url,
        first ? "first launch" : "browser restart",
        "/home/user/.config/opencode/opencode.json OK, marker OK",
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
