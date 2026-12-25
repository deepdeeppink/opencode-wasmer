export const PROJECT_ROOT = "/mnt";

// IndexedDB can clone FileSystemDirectoryHandles without copying any files.
// The per-profile Web Lock covers reading the catalog and adding new names.
export async function loadProjects(profile) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("oc:projects:" + profile, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("projects", { keyPath: "name" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.onversionchange = () => db.close();
  function transaction(mode, operation) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("projects", mode);
      const request = operation(tx.objectStore("projects"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }
  const records = await transaction("readonly", (store) => store.getAll());
  return new Projects(records, (record) =>
    transaction("readwrite", (store) => store.add(record)),
  );
}

export class Projects {
  constructor(records, save) {
    this.records = records;
    this.save = save;
    // Remember the path, but only expose the handle from a fresh picker grant.
    this.mounts = new Map(records.map(({ name }) => [name, null]));
  }

  async attach(scratch, dir) {
    for (const { name, handle } of this.records) {
      if (await dir.isSameEntry(handle)) {
        this.mounts.set(name, dir);
        return PROJECT_ROOT + "/" + name;
      }
    }

    const base =
      Array.from(dir.name)
        .slice(0, 60)
        .join("")
        .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-")
        .replace(/^[.-]+|[.-]+$/g, "") || "project";
    const taken = new Set(this.mounts.keys());
    for await (const name of scratch.keys()) taken.add(name);
    let name = base;
    for (let i = 2; taken.has(name); i++) name = base + "-" + i;
    const record = { name, handle: dir };
    await this.save(record);
    this.records.push(record);
    this.mounts.set(name, dir);
    return PROJECT_ROOT + "/" + name;
  }
}
