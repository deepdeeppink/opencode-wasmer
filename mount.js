const errors = {
  NotFoundError: "ENOENT",
  NotAllowedError: "EACCES",
  SecurityError: "EACCES",
  InvalidModificationError: "ENOTEMPTY",
  TypeMismatchError: "ENOTDIR",
  NotSupportedError: "ENOTSUP",
  NoModificationAllowedError: "EACCES",
};
function fail(code, message) {
  throw Object.assign(Error(message), { code });
}
function parts(path) {
  if (typeof path !== "string" || path.startsWith("/") || /[\\:\0]/.test(path))
    fail("EACCES", "Invalid path");
  const result = path.split("/").filter((x) => x && x !== ".");
  if (result.includes("..")) fail("EACCES", "Outside workspace");
  return result;
}
async function metadata(handle) {
  if (handle.kind === "directory") return { kind: "directory", size: 0 };
  const file = await handle.getFile();
  return {
    kind: "file",
    size: file.size,
    modified: String(BigInt(file.lastModified) * 1000000n),
  };
}
async function change(handle, operation, keepExistingData = true) {
  const stream = await handle.createWritable({
    keepExistingData,
    mode: "exclusive",
  });
  try {
    await operation(stream);
    await stream.close();
  } catch (e) {
    await stream.abort().catch(() => {});
    throw e;
  }
}

// Protocol: wasmer-sdk/js/bindgen/src/host_filesystem.rs. Each descriptor
// retains a handle, never a File snapshot. Each read obtains current bytes.
export class DirectoryVolume {
  constructor(root, { virtualTimes = false, mounts } = {}) {
    // Emulate timestamps only for the private home. Never do this
    // for a user-selected folder whose timestamps the browser owns.
    if (virtualTimes) this.times = new Map();
    this.root = root;
    this.mounts = mounts;
    this.files = new Map();
    this.next = 1;
  }
  resolve(path) {
    const names = parts(path);
    if (!this.mounts?.has(names[0])) return { root: this.root, names };
    const root = this.mounts.get(names.shift());
    // Reserve offline paths, so old sessions cannot accidentally write to
    // a temporary directory in place of a project after a reload.
    if (!root) fail("ENOENT", "Project is not mounted");
    return { root, names };
  }
  async parent({ root, names }) {
    const name = names.pop();
    if (!name) fail("EBUSY", "Cannot change a mount point");
    let dir = root;
    for (const part of names) dir = await dir.getDirectoryHandle(part);
    return [dir, name];
  }
  async lookup(path) {
    const target = this.resolve(path);
    if (!target.names.length) return target.root;
    const [dir, name] = await this.parent(target);
    try {
      return await dir.getFileHandle(name);
    } catch (e) {
      if (e.name !== "TypeMismatchError") throw e;
      return dir.getDirectoryHandle(name);
    }
  }
  async list(path, details = true) {
    const dir = await this.lookup(path);
    if (dir.kind !== "directory") fail("ENOTDIR", path);
    const entries = [];
    for await (const [name, handle] of dir.entries()) {
      entries.push({
        name,
        ...(details ? await metadata(handle) : { kind: handle.kind }),
      });
    }
    if (dir === this.root && this.mounts) {
      for (const [name, handle] of this.mounts)
        if (handle)
          entries.push({
            name,
            kind: "directory",
            ...(details && { size: 0 }),
          });
    }
    return entries;
  }
  async request(method, args = []) {
    const [key, offset, data] = args ?? [];
    switch (method) {
      case "stat":
        return {
          ...(await metadata(await this.lookup(key))),
          ...this.times?.get(key),
        };
      case "readDir":
        return this.list(key);
      case "open": {
        const [, read, write, create, exclusive, truncate, append] = args;
        const target = this.resolve(key);
        if (!target.names.length) fail("EISDIR", key);
        const [dir, name] = await this.parent(target);
        let handle;
        try {
          handle = await dir.getFileHandle(name);
          if (exclusive) fail("EEXIST", name);
        } catch (e) {
          if (e.name === "TypeMismatchError") fail("EISDIR", name);
          if (e.name !== "NotFoundError" || !(create || exclusive)) throw e;
          handle = await dir.getFileHandle(name, { create: true });
        }
        if (truncate) {
          if (!write && !append) fail("EACCES", name);
          await change(handle, (s) => s.truncate(0), false);
        }
        const id = this.next++;
        this.files.set(id, { handle, read, write: write || append, append });
        return id;
      }
      case "mkdir": {
        const target = this.resolve(key);
        if (!target.names.length) fail("EEXIST", key);
        const [dir, name] = await this.parent(target);
        try {
          await this.lookup(key);
          fail("EEXIST", key);
        } catch (e) {
          if (e.name !== "NotFoundError") throw e;
        }
        await dir.getDirectoryHandle(name, { create: true });
        return null;
      }
      case "remove": {
        const [dir, name] = await this.parent(this.resolve(key));
        await dir.removeEntry(name);
        this.times?.delete(key);
        return null;
      }
      case "rename": {
        const from = this.resolve(key);
        const to = this.resolve(offset);
        if (!from.names.length || !to.names.length)
          fail("EBUSY", "Cannot move a mount point");
        if (from.root !== to.root) fail("EXDEV", "Cannot rename across mounts");
        const handle = await this.lookup(key);
        const [dir, name] = await this.parent(to);
        if (!handle.move)
          fail("ENOTSUP", "Browser does not support native moves");
        await handle.move(dir, name);
        return null;
      }
      case "sync":
      case "flush":
        return null;
      case "close":
        this.files.delete(key);
        return null;
      case "setTimes":
        if (this.times) {
          await this.lookup(key);
          const entry = this.times.get(key) ?? {};
          if (offset != null) entry.accessed = offset;
          if (data != null) entry.modified = data;
          this.times.set(key, entry);
          return null;
        }
        fail("ENOTSUP", "Timestamps are browser managed");
      case "setFileTimes":
        fail("ENOTSUP", "Timestamps are browser managed");
    }
    const fd = this.files.get(key);
    if (!fd) fail("EBADF", "Closed descriptor");
    const { handle } = fd;
    if (method === "fileStat") return metadata(handle);
    if (!Number.isSafeInteger(offset) || offset < 0)
      fail("EIO", "Invalid offset");
    if (method === "read" && fd.read) {
      const file = await handle.getFile();
      return new Uint8Array(
        await file.slice(offset, offset + data).arrayBuffer(),
      );
    }
    if (method === "write" && fd.write) {
      const position = fd.append ? (await handle.getFile()).size : offset;
      await change(handle, (s) => s.write({ type: "write", position, data }));
      return data.length;
    }
    if (method === "setLen" && fd.write) {
      await change(handle, (s) => s.truncate(offset));
      return null;
    }
    fail("EACCES", method);
  }
}

export async function installStorage(workspace) {
  // WASI validates its fixed cwd synchronously before dispatching the worker.
  globalThis.__wasmerHostFileSystem = (mount, method, args) => {
    if (
      [1, 2, 3].includes(mount) &&
      method === "stat" &&
      !parts(args[0]).length
    )
      return { kind: "directory", size: 0 };
    // Only the preflight directory check runs on the main thread. Guest
    // readdir calls go through the asynchronous worker handler below.
    if (
      [1, 2, 3].includes(mount) &&
      method === "readDir" &&
      !parts(args[0]).length
    )
      return [];
    if (method === "sync" || method === "close") return null;
    console.warn("Unexpected main-thread filesystem call", method, args?.[0]);
    fail("ENOTSUP", method);
  };
  const { isHostFileSystemRequest, respondToHostFileSystem } = await import(
    /* @vite-ignore */ location.origin + "/sdk/dist/host-filesystem.js"
  );
  // Serialize guest requests so appends and partial updates cannot race.
  let queue = Promise.resolve();
  function enqueue(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }
  globalThis.__wasmerHandleFileSystemRpc = (request) => {
    if (!isHostFileSystemRequest(request)) return false;
    const volume =
      request.mount === 2
        ? workspace.agent
        : request.mount === 3
          ? workspace.runtime
          : workspace.volume;
    enqueue(async () => {
      try {
        if (![1, 2, 3].includes(request.mount)) fail("EACCES", "Unknown mount");
        const value = await volume.request(request.method, request.args);
        if (
          request.mount === 2 &&
          ["rename", "write", "setLen", "remove", "mkdir"].includes(
            request.method,
          )
        ) {
          clearTimeout(workspace.timer);
          workspace.timer = setTimeout(() => enqueue(workspace.backup), 300);
        }
        respondToHostFileSystem(request, { value });
      } catch (e) {
        respondToHostFileSystem(request, {
          error: {
            code:
              errors[e.name] || (typeof e.code === "string" ? e.code : "EIO"),
            message: e.message,
          },
        });
      }
    });
    return true;
  };
  return enqueue;
}
