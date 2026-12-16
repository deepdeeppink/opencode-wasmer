import { chromium } from "playwright";
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";

// Exercise the guest TLS stack without a provider credential or model call.
const probe = String.raw`
const {getCACertificates} = require('node:tls');
const {X509Certificate} = require('node:crypto');
console.log("Extra CA", getCACertificates('extra').map(cert => new X509Certificate(cert).fingerprint256));
fetch('https://ai.api.cloud.yandex.net/v1/models', {
  method:'HEAD', redirect:'manual', signal: AbortSignal.timeout(20000)
}).then(response => {
  console.log('HTTPS status', response.status);
}).catch(error => {
  console.error(error.cause || error);
  process.exitCode = 1;
});
`;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto("http://127.0.0.1:5173/");
  const result = await page.evaluate(async (script) => {
    const box = await (
      await import(document.querySelector('script[src*="/main.js"]').src)
    ).ready;
    const output = await box
      .command(box.refs.node, ["-e", script], { cwd: "/workspace" })
      .run({ timeoutMs: 60000, check: false });
    return {
      code: output.exitCode,
      out: output.stdout.text(),
      err: output.stderr.text(),
    };
  }, probe);
  console.log(result);
  assert.equal(result.code, 0);
  const expected = new X509Certificate(readFileSync("local-ca.pem"));
  assert.ok(result.out.includes(expected.fingerprint256));
  assert.match(result.out, /HTTPS status \d{3}/);
} finally {
  await browser.close();
}
