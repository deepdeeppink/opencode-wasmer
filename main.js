import { LoadingScreen } from "./loader/loading-screen.ts";
import "./loader/loading.css";
import { workspace } from "./workspace.js";

const names = [
  "wasmer/bash@=1.0.25",
  "python/python@=3.13.20",
  "wasmer/edge@=0.2.1",
  "wasmer/pi@=1.0.0",
  "curl/curl",
];
const loading = new LoadingScreen(document.querySelector("#package-downloads"));
const info = document.querySelector("#boot-detail");
const retry = document.querySelector("#retry-button");
retry.onclick = () => location.reload();

async function provision() {
  loading.reset(names);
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
  loading.complete(packages.map((p) => p.id));
  info.textContent = "Preparing /workspace…";
  await workspace.init();
  const sandbox = await runtime.sandboxes.create({
    storageHost: 1,
    packages,
    network: {
      mode: "wisp",
      url: import.meta.env.VITE_WISP_URL || "ws://127.0.0.1:4000/",
    },
    env: {
      PATH: "/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin",
      HOME: "/tmp",
      SHELL: "/bin/bash",
    },
  });

  const refs = Object.fromEntries(
    ["bash", "python", "node", "pi", "curl"].map((cmd, i) => [
      cmd,
      packages[i].command(cmd),
    ]),
  );
  sandbox.refs = refs;
  for (const [cmd, ...args] of [
    ["bash", "-c", "pwd && command -v grep"],
    ["python", "-V"],
    ["node", "-v"],
    ["pi", "--version"],
  ]) {
    info.textContent = "Checking " + cmd + "…";
    const out = await sandbox
      .command(refs[cmd], args, { cwd: "/workspace" })
      .run({ timeoutMs: 90000, check: false });
    console.log(cmd, out.exitCode, out.stdout.text(), out.stderr.text());
    if (out.exitCode) throw Error(cmd + " failed: " + out.stderr.text());
  }
  return sandbox;
}

async function start() {
  try {
    const box = await provision();

    info.textContent = "Starting Pi…";
    const { connect } = await import("./bridge.js");
    await connect(box);
    const { show } = await import("./ui.jsx");
    show();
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
