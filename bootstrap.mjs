import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { X509Certificate, timingSafeEqual } from "node:crypto";
import { identity } from "./identity.js";

async function optional(path, fallback) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}

export async function makePackage(login, dir) {
  const account = identity(login);
  const defaults = JSON.parse(
    await optional(resolve(dir, "opencode.json"), "{}"),
  );
  const pem = await optional(resolve(dir, "roots.pem"), "");
  const generate = await optional(resolve(dir, "generate.mjs"), "");
  const base = { config: defaults, ca: pem };
  const { config, ca: bundle } = generate
    ? await (
        await import(pathToFileURL(resolve(dir, "generate.mjs")))
      ).default(account, base)
    : base;
  if (typeof bundle !== "string") throw Error("Invalid CA bundle");
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw Error("Invalid OpenCode configuration");
  const blocks =
    bundle.match(
      /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,
    ) ?? [];
  if ((bundle.trim() && !blocks.length) || /PRIVATE KEY/.test(bundle))
    throw Error("Expected public CA certificates");
  const ca = blocks
    .map((block) => {
      const cert = new X509Certificate(block);
      if (
        !cert.ca ||
        Date.parse(cert.validTo) < Date.now() ||
        Date.parse(cert.validFrom) > Date.now()
      )
        throw Error("Invalid CA");
      return cert.toString();
    })
    .join("\n");
  return {
    version: 1,
    login,
    config: { username: account.user, ...config },
    ca,
  };
}

export function endpoint({
  secret,
  localLogin,
  dir = resolve("bootstrap"),
} = {}) {
  return async (req, res, next) => {
    if (req.url !== "/bootstrap.json")
      return next ? next() : res.writeHead(404).end();
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
    let login = localLogin;
    if (!login) {
      const supplied = Buffer.from(req.headers["x-bootstrap-token"] ?? "");
      const expected = Buffer.from(secret ?? "");
      if (
        expected.length < 32 ||
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      )
        return res.writeHead(403).end();
      login = req.headers["remote-user"];
    }
    try {
      res.setHeader("X-OC-Profile", identity(login).profile);
    } catch {
      return res.writeHead(401).end();
    }
    if (req.method === "HEAD") return res.end();
    try {
      res.end(JSON.stringify(await makePackage(login, dir)));
    } catch (e) {
      console.error("Bootstrap failed", e.name);
      res.writeHead(500).end();
    }
  };
}
if (import.meta.main) {
  const secret = process.env.BOOTSTRAP_TOKEN;
  if (!secret || secret.length < 32)
    throw Error("Set BOOTSTRAP_TOKEN (32+ bytes)");
  createServer(endpoint({ secret, dir: process.env.BOOTSTRAP_DIR })).listen(
    8090,
    "127.0.0.1",
  );
}
