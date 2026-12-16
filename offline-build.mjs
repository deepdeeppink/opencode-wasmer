import { build } from "vite";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import lock from "./wasmer-lock.json" with { type: "json" };

// No network fallback here. Prefetch and verify the pinned artifacts separately.
process.env.OC_BUNDLE_OFFLINE = "1";
await build();
const out = process.env.OC_TEST_BUILD === "1" ? "dist-profile" : "dist-offline";
const dir = out + "/packages";
mkdirSync(dir, { recursive: true });
for (const [id, { version, sha256, size, manifest }] of Object.entries(lock)) {
  const [namespace, packageName] = id.split("/");
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error("Invalid digest for " + id);
  const bytes = readFileSync(".registry-cache/" + sha256);
  if (
    bytes.length !== size ||
    createHash("sha256").update(bytes).digest("hex") !== sha256
  )
    throw Error("Package verification failed: " + id);
  writeFileSync(dir + "/" + sha256 + ".webc", bytes);
  const v3 = {
    piritaDownloadUrl: "https://cdn.wasmer.io/webcimages/" + sha256 + ".webc",
    piritaSha256Hash: sha256,
    webcSize: size,
    webcManifest: JSON.stringify(manifest),
  };
  const v2 = {
    piritaDownloadUrl: null,
    piritaSha256Hash: null,
    webcSize: null,
    webcManifest: null,
  };
  const entry = {
    namespace,
    packageName,
    versions: [{ version, isArchived: false, v2, v3 }],
  };
  writeFileSync(
    dir + "/" + namespace + "-" + packageName + ".json",
    JSON.stringify({
      data: {
        getPackage: entry,
        info: { defaultFrontend: "https://wasmer.io/" },
      },
    }),
  );
  console.log("Verified", id, version, size);
}
// The pinned SDK resolves transitive dependencies inside WASM. Redirect
// its two wasm-bindgen fetch imports only, never the global window fetch.
const file = out + "/sdk/pkg/wasmer_sdk_js.js";
const source = readFileSync(file, "utf8");
const anchor = "arg0.fetch(arg1)";
if (source.split(anchor).length !== 3)
  throw Error("Review Wasmer registry bindings");
copyFileSync("offline-registry.js", out + "/sdk/pkg/offline-registry.js");
writeFileSync(
  file,
  'import { offlineFetch } from "./offline-registry.js";\n' +
    source.replaceAll(anchor, "offlineFetch(arg1)"),
);
