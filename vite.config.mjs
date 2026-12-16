import { defineConfig, transformWithOxc } from "vite";
import { resolve } from "node:path";
import {
  cpSync,
  existsSync,
  readFileSync,
  writeFileSync,
  globSync,
} from "node:fs";
import { X509Certificate } from "node:crypto";
import { gzipSync } from "node:zlib";
const offline = process.env.PI_BUNDLE_OFFLINE === "1";
const publicDir = offline ? ".offline-public" : "public";
const sdk = publicDir + "/sdk";
if (offline) cpSync("public/Rio-LICENSE.txt", publicDir + "/Rio-LICENSE.txt");
cpSync("fonts/openmono/OFL.txt", sdk + "/OpenMono-OFL.txt");
writeFileSync(sdk + "/network.json", JSON.stringify({ wispOrigin: null }));
for (const dir of ["pkg", "dist"])
  cpSync("node_modules/@wasmer/sdk/" + dir, sdk + "/" + dir, {
    recursive: true,
  });
cpSync("node_modules/@mercuryworkshop/wisp-js/src", sdk + "/wisp", {
  recursive: true,
});
cpSync(sdk + "/wisp/compat_browser.mjs", sdk + "/wisp/compat.mjs");
const piRoot = "node_modules/@earendil-works/pi-coding-agent";
const piFiles = {};
const hasLocalCA = !offline && existsSync("local-ca.pem");
if (hasLocalCA) {
  const cert = new X509Certificate(readFileSync("local-ca.pem"));
  if (
    !cert.ca ||
    !cert.verify(cert.publicKey) ||
    cert.validToDate <= new Date() ||
    cert.validFromDate > new Date()
  )
    throw Error("local-ca.pem must be a current self-signed root CA");
  // Only serialize the public certificate, never the original file contents.
  piFiles["trusted-ca.pem"] = cert.toString();
}
piFiles["tui-mount.mjs"] = readFileSync("tui-mount.mjs", "utf8");
// In WASIX, pnpm forwards "view" to npm via spawnSync and crashes the
// worker. Skip only the TUI startup probe, keeping model refresh and WISP.
const startupProbe = "this.checkForPackageUpdates().then(";
let startupProbePatched = false;
// Pi 1.10 hardcodes the default agent directory in the config header and help.
const defaultSettingsHint = "~/${CONFIG_DIR_NAME}/agent/settings.json";
let settingsHintsPatched = 0;
for (const path of globSync(
  [
    "package.json",
    "LICENSE",
    "README.md",
    "CHANGELOG.md",
    "dist/bundle/**/*.js",
    "dist/modes/interactive/theme/*.json",
    "dist/modes/interactive/assets/*.png",
    "dist/core/export-html/**/*.*",
    "docs/*.md",
    "node_modules/@silvia-odwyer/photon-node/*.{js,wasm,json,md}",
  ],
  { cwd: piRoot },
)) {
  const key = path.replaceAll("\\", "/");
  if (/\.(png|wasm)$/.test(key)) {
    piFiles[key] = readFileSync(resolve(piRoot, path), "base64");
    continue;
  }
  let source = readFileSync(resolve(piRoot, path), "utf8");
  if (key.startsWith("dist/bundle/") && source.includes(defaultSettingsHint)) {
    if (!source.includes("getSettingsPath"))
      throw Error("Review Pi's settings path helper");
    source = source.replaceAll(defaultSettingsHint, () => {
      settingsHintsPatched++;
      return "${getSettingsPath()}";
    });
  }
  if (key.startsWith("dist/bundle/") && source.includes(startupProbe)) {
    source = source.replace(startupProbe, "Promise.resolve([]).then(");
    startupProbePatched = true;
  }
  // Edge.js compiles modules via Function in browser workers.
  piFiles[key] = key.startsWith("dist/bundle/")
    ? (
        await transformWithOxc(source, key, {
          define: {
            "import.meta.url": JSON.stringify("file:///pi/runtime/" + key),
            "import.meta.resolve":
              "(id => require('node:url').pathToFileURL(require.resolve(id)).href)",
          },
          sourcemap: false,
        })
      ).code
    : source;
}
for (const path of globSync(
  [
    "jiti/package.json",
    "jiti/lib/*.*",
    "jiti/dist/*.cjs",
    "jiti/LICENSE",
    "quickjs-wasi/{package.json,quickjs.wasm,LICENSE}",
  ],
  { cwd: "node_modules" },
)) {
  piFiles["node_modules/" + path.replaceAll("\\", "/")] = readFileSync(
    resolve("node_modules", path),
    path.endsWith(".wasm") ? "base64" : "utf8",
  );
}
if (!startupProbePatched) throw Error("Review Pi's TUI startup package check");
if (settingsHintsPatched !== 2) throw Error("Review Pi's settings path hints");
const piVersion = JSON.parse(piFiles["package.json"]).version;
writeFileSync(
  sdk + "/pi-" + piVersion + ".json.gz",
  gzipSync(JSON.stringify(piFiles)),
);
const net = sdk + "/dist/wisp-network.js";
writeFileSync(
  net,
  readFileSync(net, "utf8").replace(
    "@mercuryworkshop/wisp-js/client",
    "../wisp/entrypoints/client.mjs",
  ),
);
export default defineConfig({
  publicDir,
  build: { outDir: offline ? "dist-offline" : "dist" },
  optimizeDeps: { exclude: ["rioterm"] },
  define: {
    __OFFLINE__: offline,
    __PI_VERSION__: JSON.stringify(piVersion),
    __HAS_LOCAL_CA__: hasLocalCA,
  },
  server: {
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
      "\n if(options.storageHost !== undefined) builder.storageHost(options.storageHost); if(options.agentHost) builder.mountHost('/pi',options.agentHost,false);",
  ),
);
