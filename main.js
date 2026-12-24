import { identity } from "./identity.js";
import { LoadingScreen } from "./loader/loading-screen.ts";
import "./loader/loading.css";
import { workspace } from "./workspace.js";

const names = [
  "python/python@=3.13.20",
  "wasmer/edgejs@=0.2.5",
  "wasmer/grep@=3.12.0",
  "wasmer/ripgrep@=15.2.1",
];
const loading = new LoadingScreen(document.querySelector("#package-downloads"));
const info = document.querySelector("#boot-detail");
const retry = document.querySelector("#retry-button");
retry.onclick = () => location.reload();

async function loadPackages() {
  if (!crossOriginIsolated)
    throw Error("Wasmer requires cross-origin isolation.");
  const { Wasmer } = await import(
    /* @vite-ignore */ location.origin + "/sdk/dist/index.js"
  );
  const runtime = new Wasmer();
  loading.sdkReady();
  info.textContent = "Loading packages…";
  const packages = await runtime.packages.loadMany(names, {
    onProgress: (p) => loading.update(p),
  });
  info.textContent = "Preparing OpenCode…";
  return { runtime, packages };
}

async function networkConfig() {
  const res = await fetch("/sdk/network.json", { cache: "no-store" });
  if (!res.ok) throw Error("WISP configuration: HTTP " + res.status);
  const { wispOrigin } = await res.json();
  if (wispOrigin !== null) {
    const endpoint = new URL("/wisp/", wispOrigin);
    if (!["https:", "http:"].includes(endpoint.protocol))
      throw Error("Invalid WISP origin");
    const dnsUrl = new URL("dns", endpoint).href;
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    return { mode: "wisp", url: endpoint.href, dnsUrl };
  }
  return {
    mode: "wisp",
    url: import.meta.env.VITE_WISP_URL || "ws://127.0.0.1:4000/",
  };
}

async function provision({ runtime, packages }, account, pkg) {
  await workspace.init(account, pkg);
  loading.complete(packages.map((p) => p.id));
  const sandbox = await runtime.sandboxes.create({
    storageHost: 1,
    agentHost: 2,
    packages,
    network: await networkConfig(),
    env: {
      ...(pkg.env?.API_KEY ? { API_KEY: pkg.env.API_KEY } : {}),
      PATH: "/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin",
      HOME: account.home,
      USER: account.user,
      LOGNAME: account.user,
      XDG_CONFIG_HOME: account.home + "/.config",
      XDG_DATA_HOME: account.home + "/.local/share",
      XDG_STATE_HOME: account.home + "/.local/state",
      ...(pkg.ca
        ? { NODE_EXTRA_CA_CERTS: account.home + "/.config/opencode/roots.pem" }
        : {}),
      XDG_CACHE_HOME: "/tmp/.cache",
      NODE_OPTIONS: "--dns-result-order=ipv4first",
    },
  });

  sandbox.refs = { node: packages[1].command("node") };
  return sandbox;
}

// Revalidate the server identity before revealing a previously hidden tab.
// Reloading tears down the old Wasmer workers, folder handles and UI together.
function watchProfile(profile) {
  const channel = new BroadcastChannel("oc:account");
  let pending;
  function check() {
    document.documentElement.style.visibility = "hidden";
    if (pending) return pending;
    pending = fetch("/bootstrap.json", {
      method: "HEAD",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    })
      .then((response) => {
        if (!response.ok || response.headers.get("X-OC-Profile") !== profile)
          throw Error("Session changed");
        if (!document.hidden) document.documentElement.style.visibility = "";
        pending = null;
      })
      .catch(() => location.reload());
    return pending;
  }
  channel.onmessage = () => void check();
  channel.postMessage("check");
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) document.documentElement.style.visibility = "hidden";
    else void check();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void check();
  });
}
async function start() {
  try {
    loading.reset(names);
    const response = await fetch("/bootstrap.json", {
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) {
      const reason = response.headers.get("X-OC-Bootstrap-Error");
      if (response.status === 401 && reason === "identity")
        throw Error("Bootstrap HTTP 401. Проверьте Remote-User после входа.");
      throw Error("Bootstrap HTTP " + response.status + " (/bootstrap.json)");
    }
    const pkg = await response.json();
    if (
      pkg.version !== 1 ||
      typeof pkg.ca !== "string" ||
      !pkg.config ||
      typeof pkg.config !== "object" ||
      Array.isArray(pkg.config)
    )
      throw Error("Invalid bootstrap");
    if (typeof pkg.title === "string" && pkg.title.trim())
      document.title = pkg.title.trim();
    const account = identity(pkg.login);
    window.ocProfile = account.profile;
    watchProfile(account.profile);
    const loaded = await loadPackages();
    const { startWeb } = await import("./web.js");

    return await navigator.locks.request(
      "opencode:db:" + account.profile,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) throw Error("OpenCode is already running in another tab.");
        const url = new URL(location.href);
        const reset = url.searchParams.get("reset") === "true";
        const box = await provision(loaded, account, { ...pkg, reset });
        const rulesKey = "oc:rules:" + account.profile;
        if (reset) {
          localStorage.removeItem(rulesKey);
          url.searchParams.delete("reset");
          history.replaceState(history.state, "", url);
        }
        const showRules = localStorage.getItem(rulesKey)
          ? null
          : (await import("./rules.js")).showRules;
        return startWeb(box, () => showRules?.(pkg.rules, rulesKey));
      },
    );
  } catch (error) {
    console.error(error);
    loading.fail();
    info.textContent = error.message;
    retry.hidden = false;
    throw error;
  }
}
export const ready = start();
// The error is already displayed with a retry action.
ready.catch(() => {});
