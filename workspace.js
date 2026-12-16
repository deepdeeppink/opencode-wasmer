import { DirectoryVolume, installStorage } from "./mount.js";
import {
  installFile,
  pickWritableDirectory,
  setupStorage,
} from "./browser-storage.js";
import pnpmWrapper from "./pi-pnpm.sh?raw";

async function installYandexProvider(root, write) {
  // Personal provider defaults are optional and stay outside Git.
  const defaults = import.meta.glob("./models.json", {
    eager: true,
    import: "default",
  })["./models.json"];
  if (!defaults?.providers?.["cloud.yandex"]) return;
  const marker = "pi-wasmer:cloud.yandex:aliceai-llm-flash:v1";
  if (localStorage.getItem(marker)) return;
  let config = {};
  try {
    const handle = await root.getFileHandle("models.json");
    const file = await handle.getFile();
    config = JSON.parse(await file.text());
  } catch (error) {
    if (error.name !== "NotFoundError") throw error;
  }
  const isObject = (value) =>
    value && typeof value === "object" && !Array.isArray(value);
  if (
    !isObject(config) ||
    ("providers" in config && !isObject(config.providers))
  ) {
    throw new Error("Invalid /pi/models.json structure");
  }
  config.providers ??= {};
  const provider = defaults.providers["cloud.yandex"];
  const current = config.providers["cloud.yandex"];
  let changed = false;
  if (!Object.hasOwn(config.providers, "cloud.yandex")) {
    config.providers["cloud.yandex"] = provider;
    changed = true;
  } else if (
    current?.baseUrl === provider.baseUrl &&
    current.api === provider.api
  ) {
    const models = current.models ?? [];
    if (!models.some((model) => model.id === provider.models[0].id)) {
      current.models = [...models, ...provider.models];
      changed = true;
    }
  }
  if (changed) {
    await write("models.json", JSON.stringify(config, null, 2) + "\n");
  }
  localStorage.setItem(marker, "1");
}

const ru = navigator.language.startsWith("ru");
const text = (r, e) => (ru ? r : e);
export const workspace = {
  async init() {
    const storage = await setupStorage("Browser storage", () =>
      navigator.storage.getDirectory(),
    );
    const name = "temporary-" + crypto.randomUUID();
    this.volume = new DirectoryVolume(
      await setupStorage("/workspace", () =>
        storage.getDirectoryHandle(name, { create: true }),
      ),
    );
    this.agent = new DirectoryVolume(
      await setupStorage("/pi", () =>
        storage.getDirectoryHandle("pi", { create: true }),
      ),
      { virtualTimes: true },
    );
    window.addEventListener("pagehide", (e) => {
      if (!e.persisted)
        void storage.removeEntry(name, { recursive: true }).catch(() => {});
    });
    // The persistent OPFS directory is shared by all tabs on this origin.
    // Serialize first-run setup and never replace the user's Pi settings.
    await navigator.locks.request("pi-wasmer:init", async () => {
      const root = this.agent.root;
      const home = await setupStorage("/pi/home", () =>
        root.getDirectoryHandle("home", { create: true }),
      );
      const hasBashrc = await setupStorage("/pi/home/.bashrc", () =>
        home.getFileHandle(".bashrc").catch((error) => {
          if (error.name !== "NotFoundError") throw error;
          return null;
        }),
      );
      if (!hasBashrc)
        await installFile(
          root,
          "home/.bashrc",
          "# Comment out the next line to start in Bash.\npi\n",
        );
      const write = (name, value) => installFile(root, name, value);
      await write("pi-pnpm.sh", pnpmWrapper.replaceAll("\r\n", "\n"));
      // An unreadable personal config must never block access to the shell.
      if (!__OFFLINE__) {
        try {
          await installYandexProvider(root, write);
        } catch (error) {
          console.warn(
            "Could not add cloud.yandex to /pi/models.json",
            error.name,
          );
        }
      }
      const settings = await setupStorage("/pi/settings.json", () =>
        root.getFileHandle("settings.json").catch((error) => {
          if (error.name !== "NotFoundError") throw error;
          return null;
        }),
      );
      if (!settings) {
        await write(
          "settings.json",
          JSON.stringify(
            {
              npmCommand: ["bash", "/pi/pi-pnpm.sh", "pnpm"],
            },
            null,
            2,
          ),
        );
      }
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
    return (
      text("Папка подключена с правом записи", "Writable folder mounted") +
      " · " +
      this.name +
      " → /workspace"
    );
  },
  async selectFolder() {
    // Open synchronously while the submit gesture is still active.
    const dir = await pickWritableDirectory();
    // Keep the picker outside the guest I/O queue. Switch only after
    // access was granted and all earlier filesystem requests have finished.
    await this.enqueueStorage(async () => {
      if (!this.mounted && !(await this.volume.root.keys().next()).done)
        throw Error(
          text(
            "Временный /workspace не пуст. Сохраните файлы и освободите его перед mount.",
            "Save and clear the temporary files in /workspace before mounting.",
          ),
        );
      this.volume.replaceRoot(dir);
      this.mounted = true;
      this.name = dir.name;
    });
  },
};
