import { installFile } from "./browser-storage.js";
const configPath = ".config/opencode/opencode.json";
async function directory(root, path) {
  for (const name of path.split("/"))
    root = await root.getDirectoryHandle(name, { create: true });
  return root;
}
async function gzip(bytes, decode = false) {
  const stream = decode
    ? new DecompressionStream("gzip")
    : new CompressionStream("gzip");
  return new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(stream),
    ).arrayBuffer(),
  );
}
// OPFS is the live volume. Keep a compact portable snapshot when Web Storage permits.
async function snapshot(root, key) {
  let size = 0;
  const entries = [];
  async function visit(dir, prefix) {
    for await (const [name, item] of dir) {
      const path = prefix + name;
      if (item.kind === "directory") {
        entries.push([path, null]);
        await visit(item, path + "/");
        continue;
      }
      const file = await item.getFile();
      size += file.size;
      if (size > 8 * 1024 * 1024) throw Error("Large home");
      entries.push([path, new Uint8Array(await file.arrayBuffer()).toBase64()]);
    }
  }
  await visit(root, "");
  const data = (
    await gzip(new TextEncoder().encode(JSON.stringify(entries)))
  ).toBase64();
  if (data.length > 2 * 1024 * 1024) throw Error("Large snapshot");
  localStorage.setItem(key, data);
}
async function restore(root, data) {
  const bytes = await gzip(Uint8Array.fromBase64(data), true);
  for (const [path, value] of JSON.parse(new TextDecoder().decode(bytes))) {
    if (path.split("/").some((part) => !part || part === "." || part === ".."))
      throw Error("Invalid snapshot");
    if (value === null) await directory(root, path);
    else await installFile(root, path, Uint8Array.fromBase64(value));
  }
}
export async function prepareHome(storage, account, pkg) {
  const key = "oc:home:" + account.profile;
  const root = await directory(
    storage,
    "profiles/" + account.profile + "/home",
  );
  const home = await directory(root, account.user);
  const saved = localStorage.getItem(key);
  if (saved && (await home.keys().next()).done) await restore(home, saved);
  const configDir = await directory(home, ".config/opencode");
  const url = new URL(location.href);
  const flags = ["update_configuration", "update_configuraion"];
  const refresh = flags.some((key) => url.searchParams.get(key) === "true");
  let writeConfig = refresh;
  if (!refresh)
    try {
      await configDir.getFileHandle("opencode.json");
    } catch (e) {
      if (e.name !== "NotFoundError") throw e;
      writeConfig = true;
    }
  if (writeConfig) {
    await installFile(
      home,
      configPath,
      JSON.stringify(pkg.config, null, 2) + "\n",
    );
  }
  if (refresh) {
    for (const key of flags) url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
  }
  if (pkg.ca) await installFile(home, ".config/opencode/roots.pem", pkg.ca);
  else
    await configDir.removeEntry("roots.pem").catch((e) => {
      if (e.name !== "NotFoundError") throw e;
    });
  async function backup() {
    try {
      await snapshot(home, key);
    } catch (e) {
      localStorage.removeItem(key);
      console.warn("Using OPFS for home persistence", e.name);
    }
  }
  await backup();
  return { root, backup };
}
