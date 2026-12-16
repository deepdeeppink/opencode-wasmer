import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import lock from "./wasmer-lock.json" with { type: "json" };

// Only run on the connected build machine. The offline build never calls this.
mkdirSync(".registry-cache", { recursive: true });
for (const [id, { sha256, size }] of Object.entries(lock)) {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error("Invalid digest for " + id);
  const file = ".registry-cache/" + sha256;
  const verify = (bytes) =>
    bytes.length === size &&
    createHash("sha256").update(bytes).digest("hex") === sha256;
  if (existsSync(file) && verify(readFileSync(file))) continue;
  console.log("Downloading", id);
  const response = await fetch(
    "https://cdn.wasmer.io/webcimages/" + sha256 + ".webc",
  );
  if (!response.ok) throw Error(id + " HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!verify(bytes)) throw Error("Package verification failed: " + id);
  writeFileSync(file, bytes);
}
