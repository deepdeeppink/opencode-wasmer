import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  // Replace the guest only in this isolated test browser. No user credentials.
  await page.route("**/sdk/guest.cjs", (route) =>
    route.fulfill({
      body: `
fetch("https://api.kimi.ai/coding/v1/messages",{
 method:"POST",
 headers:{"content-type":"application/json","anthropic-version":"2023-06-01"},
 body:"{}"
}).then(r=>console.error("Kimi HTTP "+r.status)).catch(e=>console.error(e.message,String(e.cause)))
`,
    }),
  );
  await page.goto(process.env.OC_TEST_URL || "http://127.0.0.1:5174");
  await page.locator("#retry-button").waitFor({ timeout: 60000 });
  assert.match(await page.locator("#boot-detail").innerText(), /Kimi HTTP 401/);
  console.log(
    "Kimi reachable from Wasmer. Anonymous request rejected as expected.",
  );
} finally {
  await browser.close();
}
