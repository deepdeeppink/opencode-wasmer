import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { copyFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import { X509Certificate } from "node:crypto";
import { endpoint, makePackage } from "./bootstrap.mjs";
import { identity } from "./identity.js";

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

test("domain names do not collide and cannot escape home", () => {
  assert.equal(identity("fc\\fedorovda").home, "/home/fedorovda");
  assert.notEqual(identity("fc\\demo").profile, identity("hr\\demo").profile);
  for (const name of ["", "..", "../../x", "a\\b\\c", "a\\..", "a,b", "a%2fb"])
    assert.throws(() => identity(name));
});
test("trusted proxy, dynamic config and CA validation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "oc-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const url = (await listen(t, endpoint({ dir }))) + "/bootstrap.json";
  const get = (headers) => fetch(url, { headers });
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

test("per-login guest key and Markdown stay separate from the persisted config", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "oc-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "rules.md"), "# Правила\n");
  await writeFile(
    join(dir, "generate.mjs"),
    `
    export default ({login}, base) => ({
      ...base,
      env: {
        demo: {API_KEY:"user-test-key"},
        broken: {HOME:"/home/other"},
        invalid: {API_KEY:42}
      }[login]
    })
  `,
  );
  const result = await makePackage("demo", dir);
  assert.deepEqual(result.env, { API_KEY: "user-test-key" });
  assert.deepEqual(result.config, { username: "demo" });
  assert.equal(result.rules, "# Правила\n");
  assert.deepEqual((await makePackage("user", dir)).env, {});
  await assert.rejects(makePackage("broken", dir), /Invalid guest environment/);
  await assert.rejects(
    makePackage("invalid", dir),
    /Invalid guest environment/,
  );
  await writeFile(join(dir, "rules.md"), "");
  assert.equal((await makePackage("user", dir)).rules, "");
});

test("Windmill looks up the verified email on each GET, never on HEAD", async (t) => {
  const requests = [];
  const api = await listen(t, (req, res) => {
    const email = req.headers["x-mcp-email"];
    const query = new URL(req.url, "http://localhost").searchParams;
    requests.push([
      req.method,
      email,
      req.headers.authorization,
      Object.fromEntries(query),
    ]);
    if (email === "failed@example.org") return res.writeHead(503).end();
    if (email === "redirect@example.org")
      return res.writeHead(302, { Location: "/login" }).end();
    res.setHeader("Content-Type", "application/json");
    if (email === "null@example.org") return res.end("null");
    if (email === "invalid@example.org") return res.end("private-response");
    const data =
      email === "empty@example.org" ? " " : "test-" + requests.length;
    res.end(JSON.stringify({ data }));
  });
  for (const name of ["WINDMILL_KEY_URL", "WINDMILL_API_KEY"]) {
    const saved = process.env[name];
    t.after(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
  }
  process.env.WINDMILL_KEY_URL = api + "/job";
  process.env.WINDMILL_API_KEY = "fixture-token";
  const dir = await mkdtemp(join(tmpdir(), "oc-api-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(
    new URL("./bootstrap.example/generate.mjs", import.meta.url),
    join(dir, "generate.mjs"),
  );
  const url = (await listen(t, endpoint({ dir }))) + "/bootstrap.json";
  const headers = {
    "Remote-User": "fc\\demo",
    "Remote-Email": "alias@example.org",
  };
  await fetch(url, { headers, method: "HEAD" });
  for (const partial of [
    { "Remote-Email": headers["Remote-Email"] },
    { "Remote-User": headers["Remote-User"] },
    { ...headers, "Remote-Email": "a@a.test,b@b.test" },
    { ...headers, "Remote-Email": "invalid" },
  ]) {
    const result = await (await fetch(url, { headers: partial })).json();
    assert.deepEqual(result.env, {});
  }
  assert.equal(requests.length, 0);
  for (const [index, email] of [
    "alias@example.org",
    "other@example.org",
    "alias@example.org",
  ].entries()) {
    const result = await (
      await fetch(url, { headers: { ...headers, "Remote-Email": email } })
    ).json();
    assert.deepEqual(requests[index], [
      "GET",
      email,
      "Bearer fixture-token",
      {
        payload: "e30=",
        include_header: "x-mcp-email",
      },
    ]);
    assert.ok(!JSON.stringify(result).includes("fixture-token"));
    assert.equal(result.login, "fc\\demo");
    assert.equal(result.email, undefined);
    assert.deepEqual(result.config, { username: "demo" });
    assert.deepEqual(result.env, { API_KEY: "test-" + (index + 1) });
  }
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args.join(" ")));
  for (const [name, stage] of [
    ["failed", "HTTP 503"],
    ["redirect", "HTTP 302"],
    ["empty", "missing data"],
    ["null", "null"],
    ["invalid", "JSON"],
  ]) {
    await assert.rejects(makePackage("demo", dir, name + "@example.org"));
    assert.ok(logs.at(-1).startsWith("[windmill] " + stage + " "));
  }
  assert.equal(requests.length, 8);
  delete process.env.WINDMILL_API_KEY;
  await assert.rejects(
    makePackage("demo", dir, "alias@example.org"),
    /Missing Windmill token/,
  );
  process.env.WINDMILL_KEY_URL = "";
  assert.deepEqual(
    (await makePackage("demo", dir, "alias@example.org")).env,
    {},
  );
  assert.equal(requests.length, 8);
  assert.doesNotMatch(
    logs.join(" "),
    /fixture-token|private-response|@example.org/,
  );
});
