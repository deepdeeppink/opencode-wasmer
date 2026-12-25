import { endpoint } from "./bootstrap.mjs";
import { PROJECT_ROOT } from "./projects.js";
import { createHash } from "node:crypto";
import { defineConfig } from "vite";
import { rmSync, cpSync, readFileSync, writeFileSync } from "node:fs";
const offline = process.env.OC_BUNDLE_OFFLINE === "1";
const publicDir = offline ? ".offline-public" : "public";
const sdk = publicDir + "/sdk";
cpSync(".upstream/LICENSE", publicDir + "/OpenCode-LICENSE.txt");
if (offline)
  rmSync(".offline-public/opencode", { recursive: true, force: true });
cpSync(".upstream/packages/app/dist", publicDir + "/opencode", {
  recursive: true,
});
cpSync("node_modules/sql.js/dist/sql-wasm.wasm", sdk + "/sql-wasm.wasm");
cpSync("node_modules/.guest.cjs", sdk + "/guest.cjs");
writeFileSync(sdk + "/network.json", JSON.stringify({ wispOrigin: null }));
for (const dir of ["pkg", "dist"])
  cpSync("node_modules/@wasmer/sdk/" + dir, sdk + "/" + dir, {
    recursive: true,
  });
// Wasmer 0.19.1 always mounts storageHost at a fixed path. Adding a second
// mountHost would leave that path visible. Change only the packaged copy.
const coreFile = "/pkg/wasmer_sdk_js_bg.wasm";
const core = readFileSync("node_modules/@wasmer/sdk" + coreFile);
const originalRoot = "/workspace";
// Rust paths ignore trailing separators. Preserve every WASM data offset
// and the byte lengths of the SDK's static strings.
const mountPath = PROJECT_ROOT.padEnd(originalRoot.length, "/");
if (
  createHash("sha256").update(core).digest("hex") !==
    "4935fe09e581c3c6d4da4e547125d828ba4bcfb7a9587da1b86f2f9e5ba1a9d4" ||
  Buffer.byteLength(mountPath) !== originalRoot.length
)
  throw Error("Review Wasmer storage root before upgrading the SDK");
for (
  let at = core.indexOf(originalRoot);
  at !== -1;
  at = core.indexOf(originalRoot, at + originalRoot.length)
)
  core.write(mountPath, at);
writeFileSync(sdk + coreFile, core);
cpSync("node_modules/@mercuryworkshop/wisp-js/src", sdk + "/wisp", {
  recursive: true,
});
cpSync(sdk + "/wisp/compat_browser.mjs", sdk + "/wisp/compat.mjs");
const html = publicDir + "/opencode/index.html";
cpSync("bridge.js", publicDir + "/opencode/bridge.js");
if (!readFileSync(html, "utf8").includes("/opencode/bridge.js"))
  throw Error("Rebuild the embedded app with npm run build:web");
const net = sdk + "/dist/wisp-network.js";
writeFileSync(
  net,
  readFileSync(net, "utf8").replace(
    "@mercuryworkshop/wisp-js/client",
    "../wisp/entrypoints/client.mjs",
  ),
);
function local(server) {
  server.middlewares.use(
    endpoint({
      title: process.env.APP_TITLE,
      localLogin: process.env.OC_LOCAL_LOGIN || "user",
      dir: process.env.BOOTSTRAP_DIR,
    }),
  );
}
export default defineConfig({
  plugins: [
    {
      name: "local-bootstrap",
      configureServer: local,
      configurePreviewServer: local,
    },
  ],
  publicDir,
  build: {
    outDir: offline ? "dist-offline" : "dist",
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  server: {
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/bootstrap/**"],
    },
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
});
// Enable the storageHost binding shipped in the pinned SDK's WASM core.
const entry = sdk + "/dist/index.js";
// A dev-server restart and production build can write the same output.
// Always apply the patch to the pristine SDK, never to the generated file.
const source = readFileSync("node_modules/@wasmer/sdk/dist/index.js", "utf8");
const marker = "const builder = client.sandbox();";
if (!source.includes(marker)) throw Error("Wasmer storage hook needs updating");
writeFileSync(
  entry,
  source.replace(
    marker,
    marker +
      "\n if(options.storageHost !== undefined) builder.storageHost(options.storageHost); if(options.agentHost) {builder.mountHost('/home',options.agentHost,false);builder.mountHost('/runtime',3,true);}",
  ),
);
