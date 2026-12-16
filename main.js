import { LoadingScreen } from "./loader/loading-screen.ts";
import "./loader/loading.css";
import { workspace } from "./workspace.js";
import { installFile } from "./browser-storage.js";

const names = [
  "wasmer/bash@=1.0.25",
  "python/python@=3.13.20",
  "wasmer/edgejs@=0.2.5",
  "curl/curl",
  "wasmer/grep@=3.12.0",
  "wasmer/ripgrep@=15.2.1",
  "wasmer/sed@=4.9.0",
  "wasmer/findutils@=0.10.1",
  "wasmer/fd@=10.5.1",
];
const piVersion = __PI_VERSION__;
const piName = "pi/agent";
const cli = "/pi/runtime/dist/bundle/cli.js";
async function installPi() {
  const res = await fetch("/sdk/pi-" + piVersion + ".json.gz");
  if (!res.ok) throw Error("Pi download failed: " + res.status);
  const files = await (
    res.headers.has("content-encoding")
      ? res
      : new Response(res.body.pipeThrough(new DecompressionStream("gzip")))
  ).json();
  files["bin/pi"] = "#!/bin/bash\nexec node " + cli + ' "$@"\n';
  for (const [path, content] of Object.entries(files)) {
    await installFile(
      workspace.agent.root,
      "runtime/" + path,
      /\.(png|wasm)$/.test(path)
        ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
        : content,
    );
  }
}
const loading = new LoadingScreen(document.querySelector("#package-downloads"));
const info = document.querySelector("#boot-detail");
const retry = document.querySelector("#retry-button");
retry.onclick = () => location.reload();

async function loadPackages() {
  loading.reset([...names, piName]);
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
  info.textContent = "Preparing " + piName + "…";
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

async function provision({ runtime, packages }) {
  await workspace.init();
  await navigator.locks.request("pi-wasmer:runtime", installPi);
  loading.complete(packages.map((p) => p.id));
  const sandbox = await runtime.sandboxes.create({
    storageHost: 1,
    agentHost: 2,
    packages,
    network: await networkConfig(),
    env: {
      ...(__OFFLINE__ ? { PI_OFFLINE: "1" } : {}),
      PATH: "/pi/runtime/bin:/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin",
      HOME: "/pi/home",
      XDG_CACHE_HOME: "/tmp/.cache",
      PI_CODING_AGENT_DIR: "/pi",
      PI_CLI_PATH: cli,
      ...(__HAS_LOCAL_CA__
        ? { NODE_EXTRA_CA_CERTS: "/pi/runtime/trusted-ca.pem" }
        : {}),
      NODE_OPTIONS: "--dns-result-order=ipv4first",
      SHELL: "/bin/bash",
    },
  });

  const refs = Object.fromEntries(
    ["bash", "python", "node", "curl"].map((cmd, i) => [
      cmd,
      packages[i].command(cmd),
    ]),
  );
  sandbox.refs = refs;
  sandbox.pi = (args, options) =>
    sandbox.command(refs.node, [cli, ...args], options);
  return sandbox;
}

async function start() {
  try {
    const loaded = await loadPackages();
    const { startTerminal } = await import("./tui.js");
    const box = await startTerminal(() => provision(loaded));
    document.querySelector(".boot-screen").remove();
    return box;
  } catch (error) {
    console.error(error);
    loading.fail();
    info.textContent = error.message;
    retry.hidden = false;
    throw error;
  }
}
export const ready = start();
