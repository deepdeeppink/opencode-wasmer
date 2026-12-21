import { prepareHome } from "./home.js";
import { DirectoryVolume, installStorage } from "./mount.js";
import { pickWritableDirectory, setupStorage } from "./browser-storage.js";
const ru = navigator.language.startsWith("ru");
const text = (r, e) => (ru ? r : e);
export const workspace = {
  async init(account, pkg) {
    const storage = await setupStorage("Browser storage", () =>
      navigator.storage.getDirectory(),
    );
    // File System Access remembers the last directory for each picker ID.
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(account.profile),
    );
    this.pickerId = Array.from(new Uint8Array(digest, 0, 16), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const name = "temporary-" + crypto.randomUUID();
    this.volume = new DirectoryVolume(
      await setupStorage("/workspace", () =>
        storage.getDirectoryHandle(name, { create: true }),
      ),
    );
    const { root, backup } = await prepareHome(storage, account, pkg);
    this.agent = new DirectoryVolume(root, { virtualTimes: true });
    this.runtime = new DirectoryVolume(
      await storage.getDirectoryHandle("opencode-runtime", { create: true }),
    );
    this.backup = backup;
    window.addEventListener("pagehide", (e) => {
      if (!e.persisted)
        void storage.removeEntry(name, { recursive: true }).catch(() => {});
    });
    void navigator.storage.persist?.().catch(() => {});
    this.enqueueStorage = await installStorage(this);
  },
  async attach(log) {
    if (this.pending)
      throw Error(text("Подключение уже выполняется", "Mount in progress"));
    if (!window.showDirectoryPicker)
      throw Error(
        text(
          "Для выбора папки откройте приложение по HTTPS или на localhost в Chrome или Edge",
          "Open the app over HTTPS or localhost in desktop Chrome or Edge",
        ),
      );
    // Share the actual operation so callers wait for success or the same failure.
    this.pending = this.selectFolder(log);
    try {
      await this.pending;
    } finally {
      this.pending = null;
    }
    return (
      text("Папка подключена с правом записи", "Writable folder mounted") +
      " · " +
      this.name +
      " → /workspace"
    );
  },
  async selectFolder(log) {
    // Open synchronously while the submit gesture is still active.
    const dir = await pickWritableDirectory(this.pickerId, log);
    log("storage.queued");
    // Keep the picker outside the guest I/O queue. Switch only after
    // access was granted and all earlier filesystem requests have finished.
    await this.enqueueStorage(async () => {
      log("storage.acquired", { openDescriptors: this.volume.files.size });
      const occupied =
        !this.mounted && !(await this.volume.root.keys().next()).done;
      log("temporary.checked", { occupied });
      if (occupied)
        throw Error(
          text(
            "Временный /workspace не пуст. Сохраните файлы и освободите его перед mount.",
            "Save and clear the temporary files in /workspace before mounting.",
          ),
        );
      this.volume.replaceRoot(dir);
      this.mounted = true;
      this.name = dir.name;
      log("storage.switched", {
        folder: this.name,
        target: "/workspace",
        sameHandle: this.volume.root === dir,
      });
    });
  },
};
