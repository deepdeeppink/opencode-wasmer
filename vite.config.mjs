import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
import { resolve } from "node:path";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
const sdk = "public/sdk";
for (const dir of ["pkg", "dist"])
  cpSync("node_modules/@wasmer/sdk/" + dir, sdk + "/" + dir, {
    recursive: true,
  });
cpSync("node_modules/@mercuryworkshop/wisp-js/src", sdk + "/wisp", {
  recursive: true,
});
cpSync(sdk + "/wisp/compat_browser.mjs", sdk + "/wisp/compat.mjs");
const net = sdk + "/dist/wisp-network.js";
writeFileSync(
  net,
  readFileSync(net, "utf8").replace(
    "@mercuryworkshop/wisp-js/client",
    "../wisp/entrypoints/client.mjs",
  ),
);
export default defineConfig({
  plugins: [piWorkspace(), tailwind()],
  resolve: {
    alias: {
      "@": resolve("upstream"),
      "next/navigation": resolve("navigation.jsx"),
      "next/dynamic": resolve("dynamic.jsx"),
      "next/image": resolve("image.jsx"),
      react: resolve("upstream/node_modules/react"),
      "react-dom": resolve("upstream/node_modules/react-dom"),
    },
  },
  define: {
    "process.env.NEXT_PUBLIC_APP_VERSION": '"0.22.2"',
    "process.env.NEXT_PUBLIC_PI_VERSION": '"1.0.0"',
    "process.env.NODE_ENV": '"development"',
  },
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  optimizeDeps: { entries: ["ui.jsx"] },
});
import { piWorkspace } from "./pi-workspace.mjs";
// Enable the storageHost binding shipped in the pinned SDK's WASM core.
const entry = sdk + "/dist/index.js";
const source = readFileSync(entry, "utf8");
const marker = "const builder = client.sandbox();";
if (!source.includes(marker)) throw Error("Wasmer storage hook needs updating");
writeFileSync(
  entry,
  source.replace(
    marker,
    marker +
      "\n if(options.storageHost !== undefined) builder.storageHost(options.storageHost);",
  ),
);
