// Only retry idempotent setup operations, never arbitrary guest writes.
export async function setupStorage(path, operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const stale =
        ["InvalidStateError", "NotReadableError"].includes(error.name) ||
        /state cached in an interface object/i.test(error.message);
      if (!stale || attempt >= 2)
        throw new Error(`${path}: ${error.name}: ${error.message}`, {
          cause: error,
        });
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

export async function installFile(root, path, content) {
  const bytes =
    typeof content === "string" ? new TextEncoder().encode(content) : content;
  await setupStorage(path, async () => {
    const parts = path.split("/");
    const name = parts.pop();
    let dir = root;
    for (const part of parts)
      dir = await dir.getDirectoryHandle(part, { create: true });
    const handle = await dir.getFileHandle(name, { create: true });
    const file = await handle.getFile();
    if (file.size === bytes.length && file.size) {
      const old = new Uint8Array(await file.arrayBuffer());
      if (old.every((byte, i) => byte === bytes[i])) return;
    }
    const writer = await handle.createWritable();
    try {
      await writer.write(bytes);
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
  });
}

export async function pickWritableDirectory(id) {
  let dir;
  try {
    dir = await window.showDirectoryPicker({
      mode: "read",
      id,
      startIn: "documents",
    });
  } catch (error) {
    if (error.name !== "AbortError") throw error;
    throw Object.assign(
      new Error(
        "Folder selection cancelled or blocked by browser. Try a local project subfolder. " +
          error.message,
      ),
      { cancelled: true },
    );
  }
  const options = { mode: "readwrite" };
  try {
    if (
      (await dir.queryPermission(options)) === "granted" ||
      (await dir.requestPermission(options)) === "granted"
    )
      return dir;
  } catch (error) {
    throw new Error(`Folder write access: ${error.name}: ${error.message}`, {
      cause: error,
    });
  }
  throw new Error(
    "Write permission denied. Allow file editing in site settings and retry mount.",
  );
}
