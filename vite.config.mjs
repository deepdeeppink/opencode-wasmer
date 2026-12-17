import { endpoint } from "./bootstrap.mjs";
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
cpSync("node_modules/@mercuryworkshop/wisp-js/src", sdk + "/wisp", {
  recursive: true,
});
cpSync(sdk + "/wisp/compat_browser.mjs", sdk + "/wisp/compat.mjs");
const html = publicDir + "/opencode/index.html";
cpSync("bridge.js", publicDir + "/opencode/bridge.js");
writeFileSync(
  html,
  readFileSync(html, "utf8").replace(
    "<head>",
    '<head><script src="/opencode/bridge.js"></script>',
  ),
);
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
