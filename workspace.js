import { DirectoryVolume, installStorage } from "./mount.js";

const ru = navigator.language.startsWith("ru");
const text = (r, e) => (ru ? r : e);
export const workspace = {
  async init() {
    const storage = await navigator.storage.getDirectory();
    const name = "temporary-" + crypto.randomUUID();
    this.volume = new DirectoryVolume(
      await storage.getDirectoryHandle(name, { create: true }),
    );
    window.addEventListener("pagehide", (e) => {
      if (!e.persisted)
        void storage.removeEntry(name, { recursive: true }).catch(() => {});
    });
    await installStorage(this);
  },
  hint: text(
    "!mount — подключить локальную папку для записи",
    "!mount — connect a writable folder",
  ),
  async attach() {
    if (this.busy?.())
      throw Error(
        text(
          "Дождитесь завершения команды",
          "Wait for the current command to finish",
        ),
      );
    if (this.mounted)
      throw Error(
        text(
          "Папка уже подключена. Для смены перезагрузите страницу.",
          "Already mounted. Reload to switch folders.",
        ),
      );
    if (this.pending)
      throw Error(text("Подключение уже выполняется", "Mount in progress"));
    if (!window.showDirectoryPicker)
      throw Error(
        text(
          "Для !mount откройте приложение в Chrome или Edge",
          "Use desktop Chrome or Edge for !mount",
        ),
      );
    // Share the actual operation so callers wait for success or the same failure.
    this.pending = this.selectFolder();
    try {
      await this.pending;
    } finally {
      this.pending = null;
    }
    window.dispatchEvent(new Event("workspace-mounted"));
    return (
      text("Папка подключена с правом записи", "Writable folder mounted") +
      " · " +
      this.name +
      " → /workspace"
    );
  },
  async selectFolder() {
    // Open synchronously while the submit gesture is still active.
    const dir = await window.showDirectoryPicker({ mode: "readwrite" });
    if ((await dir.requestPermission({ mode: "readwrite" })) !== "granted")
      throw Error(text("Нет разрешения на запись", "Write permission denied"));
    if (!(await this.volume.root.keys().next()).done)
      throw Error(
        text(
          "Временный /workspace не пуст. Сохраните файлы и освободите его перед !mount.",
          "Save and clear the temporary files in /workspace before mounting.",
        ),
      );
    this.volume = new DirectoryVolume(dir);
    this.mounted = true;
    this.name = dir.name;
  },
};
