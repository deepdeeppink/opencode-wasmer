import { createServer } from "node:http";
import { readFileSync, createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { endpoint } from "./bootstrap.mjs";
import { createGateway } from "./wisp/server.mjs";
import { policy } from "./wisp/access.mjs";

const types = {
  html: "text/html",
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
  json: "application/json",
  webmanifest: "application/manifest+json",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  aac: "audio/aac",
  txt: "text/plain",
};
function origin(value) {
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.origin !== value)
    throw Error("Expected an HTTP(S) origin without path");
  return value;
}
export function application(env, root = resolve("dist-offline")) {
  const wispOrigin = origin(env.WISPER_ORIGIN);
  const secret = env.BOOTSTRAP_TOKEN;
  if (!secret || secret.length < 32)
    throw Error("BOOTSTRAP_TOKEN must contain at least 32 characters");
  const bootstrap = endpoint({ secret, dir: env.BOOTSTRAP_DIR });
  return createServer(async (req, res) => {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
    if (req.url === "/bootstrap.json") return bootstrap(req, res);
    try {
      const path = decodeURIComponent(
        new URL(req.url, "http://localhost").pathname,
      );
      if (path === "/sdk/network.json") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify({ wispOrigin }));
      }
      const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
      if (!file.startsWith(root + sep)) return res.writeHead(404).end();
      const meta = await stat(file);
      if (!meta.isFile()) return res.writeHead(404).end();
      res.writeHead(200, {
        "Content-Length": meta.size,
        "Content-Type":
          types[extname(file).slice(1)] || "application/octet-stream",
      });
      if (req.method === "HEAD") return res.end();
      await pipeline(createReadStream(file), res);
    } catch {
      if (!res.headersSent) res.writeHead(404).end();
      else res.destroy();
    }
  });
}
if (import.meta.main) {
  const app = application(process.env);
  const rules = JSON.parse(readFileSync("/etc/wisp/access.json", "utf8"));
  // WASIX opens TCP connections to numeric addresses returned by DNS.
  const acl = policy(rules);
  const addresses = await Promise.all(
    rules.allow
      .filter((r) => !r.host.includes("/") && r.host !== "*")
      .map(async (rule) =>
        (await acl.addresses(rule.host)).map(({ address }) => ({
          host: address,
          ports: rule.ports,
        })),
      ),
  );
  const gateway = createGateway(
    policy({ ...rules, allow: [...rules.allow, ...addresses.flat()] }),
    origin(process.env.APP_ORIGIN),
  );
  gateway.listen(4000, "0.0.0.0");
  app.listen(8080, "0.0.0.0");
}
