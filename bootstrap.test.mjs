import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import { X509Certificate } from "node:crypto";
import { endpoint, makePackage } from "./bootstrap.mjs";
import { identity } from "./identity.js";

test("domain names do not collide and cannot escape home", () => {
  assert.equal(identity("fc\\fedorovda").home, "/home/fedorovda");
  assert.notEqual(identity("fc\\demo").profile, identity("hr\\demo").profile);
  for (const name of ["", "..", "../../x", "a\\b\\c", "a\\..", "a,b", "a%2fb"])
    assert.throws(() => identity(name));
});
test("trusted proxy, dynamic config and CA validation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "oc-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = createServer(endpoint({ dir }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const get = (headers) =>
    fetch("http://127.0.0.1:" + server.address().port + "/bootstrap.json", {
      headers,
    });
  for (const headers of [{}, { "Remote-User": "" }]) {
    const fallback = await get(headers);
    assert.equal(fallback.status, 200);
    assert.equal((await fallback.json()).login, "user");
  }
  assert.equal((await get({ "Remote-User": "../user" })).status, 401);
  await writeFile(join(dir, "opencode.json"), '{"model":"default"}');
  await writeFile(
    join(dir, "generate.mjs"),
    "export default async ({user},base)=>({...base,config:{...base.config,username:user}})",
  );
  await writeFile(
    join(dir, "roots.pem"),
    rootCertificates.find(
      (p) => Date.parse(new X509Certificate(p).validTo) > Date.now(),
    ),
  );
  const response = await get({ "Remote-User": "fc\\demo" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(response.headers.get("X-OC-Profile"), "fc%5Cdemo");
  const head = await fetch(response.url, {
    method: "HEAD",
    headers: { "Remote-User": "hr\\demo" },
  });
  assert.equal(head.headers.get("X-OC-Profile"), "hr%5Cdemo");
  const fallbackHead = await fetch(response.url, { method: "HEAD" });
  assert.equal(fallbackHead.status, 200);
  assert.equal(fallbackHead.headers.get("X-OC-Profile"), "user");
  const result = await response.json();
  assert.deepEqual(result.config, { model: "default", username: "demo" });
  assert.match(result.ca, /BEGIN CERTIFICATE/);
  await writeFile(join(dir, "roots.pem"), "-----BEGIN PRIVATE KEY-----");
  await assert.rejects(makePackage("demo", dir));
});
