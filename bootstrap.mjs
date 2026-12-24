import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { X509Certificate } from "node:crypto";
import { identity } from "./identity.js";

async function optional(path, fallback) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}

export async function makePackage(login, dir, email) {
  const account = identity(login);
  const defaults = JSON.parse(
    await optional(resolve(dir, "opencode.json"), "{}"),
  );
  const pem = await optional(resolve(dir, "roots.pem"), "");
  const rules = await optional(resolve(dir, "rules.md"));
  const generate = await optional(resolve(dir, "generate.mjs"), "");
  const base = { config: defaults, ca: pem };
  const {
    config,
    ca: bundle,
    env = {},
  } = generate
    ? await (
        await import(pathToFileURL(resolve(dir, "generate.mjs")))
      ).default({ ...account, email }, base)
    : base;
  if (typeof bundle !== "string") throw Error("Invalid CA bundle");
  if (
    !env ||
    typeof env !== "object" ||
    Array.isArray(env) ||
    Object.keys(env).some((key) => key !== "API_KEY") ||
    (env.API_KEY !== undefined &&
      (typeof env.API_KEY !== "string" || env.API_KEY.includes("\0")))
  )
    throw Error("Invalid guest environment");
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
    env: env.API_KEY ? { API_KEY: env.API_KEY } : {},
    rules,
    ca,
  };
}

export function endpoint({
  title,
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
    const remoteUser = req.headers["remote-user"];
    const login = remoteUser || localLogin || "user";
    try {
      res.setHeader("X-OC-Profile", identity(login).profile);
    } catch {
      return res.writeHead(401, { "X-OC-Bootstrap-Error": "identity" }).end();
    }
    if (req.method === "HEAD") return res.end();
    // Keep the address server-side. Never issue keys to the shared fallback
    // profile, or pick an address from a combined header with multiple values.
    const address = remoteUser && req.headers["remote-email"]?.trim();
    const email =
      address && /^[^\s,@<>]+@[^\s,@<>]+$/.test(address) ? address : undefined;
    try {
      res.end(
        JSON.stringify({
          ...(await makePackage(login, dir, email)),
          title: title?.trim() || undefined,
        }),
      );
    } catch (e) {
      console.error("Bootstrap failed", e.name);
      res.writeHead(500).end();
    }
  };
}
