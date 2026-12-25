import { prepareHome } from "./home.js";
import { DirectoryVolume, installStorage } from "./mount.js";
import { loadProjects, PROJECT_ROOT } from "./projects.js";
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
    this.projects = await setupStorage("Project paths", () =>
      loadProjects(account.profile),
    );
    this.volume = new DirectoryVolume(
      await setupStorage(PROJECT_ROOT, () =>
        storage.getDirectoryHandle(name, { create: true }),
      ),
      { mounts: this.projects.mounts },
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
  async attach() {
    if (this.pending)
      throw Error(text("Подключение уже выполняется", "Mount in progress"));
    if (!window.showDirectoryPicker)
      throw Error(
        text(
          "Для выбора папки откройте приложение по HTTPS или на localhost в Chrome или Edge",
          "Open the app over HTTPS or localhost in desktop Chrome or Edge",
        ),
      );
    this.pending = this.selectFolder();
    try {
      return await this.pending;
    } finally {
      this.pending = null;
    }
  },
  async selectFolder() {
    // Open synchronously while the submit gesture is still active.
    const dir = await pickWritableDirectory(this.pickerId);
    // Serialize name allocation with writes to the temporary /mnt.
    return this.enqueueStorage(() =>
      this.projects.attach(this.volume.root, dir),
    );
  },
};
