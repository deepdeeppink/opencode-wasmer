// Separate normal UI state, drafts and cross-tab notifications by full identity.
if (!parent.ocProfile) throw Error("Open OpenCode from the Wasmer launch page");
const prefix = "oc:ui:" + parent.ocProfile + ":";
function isolate(storage) {
  const keys = () => Object.keys(storage).filter((k) => k.startsWith(prefix));
  const api = {
    get length() {
      return keys().length;
    },
    key(i) {
      return keys()[i]?.slice(prefix.length) ?? null;
    },
    getItem(k) {
      return storage.getItem(prefix + k);
    },
    setItem(k, v) {
      storage.setItem(prefix + k, v);
    },
    removeItem(k) {
      storage.removeItem(prefix + k);
    },
    clear() {
      for (const key of keys()) storage.removeItem(key);
    },
  };
  return new Proxy(api, {
    get(target, k) {
      return k in target ? target[k] : (target.getItem(k) ?? undefined);
    },
    set(target, k, v) {
      target.setItem(k, v);
      return true;
    },
    deleteProperty(target, k) {
      target.removeItem(k);
      return true;
    },
    ownKeys() {
      return keys().map((k) => k.slice(prefix.length));
    },
    getOwnPropertyDescriptor(target, k) {
      if (target.getItem(k) !== null)
        return { enumerable: true, configurable: true };
    },
  });
}
for (const key of ["localStorage", "sessionStorage"])
  Object.defineProperty(window, key, { value: isolate(window[key]) });
for (const method of ["open", "deleteDatabase"]) {
  const call = indexedDB[method].bind(indexedDB);
  indexedDB[method] = (name, ...args) => call(prefix + name, ...args);
}
window.BroadcastChannel = class extends BroadcastChannel {
  constructor(name) {
    super(prefix + name);
  }
};

// Browser storage events include the full key and value from sibling tabs.
window.addEventListener(
  "storage",
  (event) => {
    if (!event.key?.startsWith(prefix)) event.stopImmediatePropagation();
  },
  true,
);
const getRoot = navigator.storage.getDirectory.bind(navigator.storage);
navigator.storage.getDirectory = async () => {
  const profiles = await (await getRoot()).getDirectoryHandle("profiles");
  const account = await profiles.getDirectoryHandle(parent.ocProfile);
  return account.getDirectoryHandle("home");
};
const original = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input.url ?? input, location.href);
  if (
    url.origin === location.origin &&
    /^\/(opencode\/)?api\//.test(url.pathname)
  )
    return parent.guestFetch(new Request(input, init));
  return original(input, init);
};
history.replaceState(null, "", "/opencode/");
