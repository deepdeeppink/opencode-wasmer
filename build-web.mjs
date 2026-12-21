import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const cwd = ".upstream";
if (!existsSync(cwd))
  execFileSync(
    "git",
    [
      "clone",
      "--depth",
      "1",
      "--branch",
      "v2.5.1",
      "https://github.com/anomalyco/opencode.git",
      cwd,
    ],
    { stdio: "inherit" },
  );
if (
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim() !== "d98c6c183c72d0f9aa66108721b2a27c04936df2"
)
  throw Error("Unexpected OpenCode revision");
const bun = resolve(
  process.platform === "win32" &&
    existsSync("node_modules/@oven/bun-windows-x64/bin/bun.exe")
    ? "node_modules/@oven/bun-windows-x64/bin/bun.exe"
    : process.platform === "win32"
      ? "node_modules/bun/bin/bun.exe"
      : "node_modules/.bin/bun",
);
execFileSync(
  bun,
  [
    "install",
    "--frozen-lockfile",
    "--ignore-scripts",
    "--filter",
    "@opencode/app",
  ],
  { cwd, stdio: "inherit" },
);
const picker = cwd + "/packages/app/src/workspaces/selection/picker.tsx";
const original = readFileSync(picker, "utf8");
const marker = "return (input: DirectoryPickerInput) => {";
if (!original.includes(marker)) throw Error("Check OpenCode directory picker");
try {
  writeFileSync(
    picker,
    original.replace(
      marker,
      marker +
        `
// Wasmer serves the embedded app on both localhost and deployment domains.
const own = servers.ownUrl()
if (own && ServerConnection.http(input.server)?.url === own &&
    new URL(own).origin === location.origin && window.parent !== window &&
    window.parent.mountProject) {
 void window.parent.mountProject().then(input.onSelect)
 return
}
`,
    ),
  );
  execFileSync(
    bun,
    ["run", "build", "--base=/opencode/", "--sourcemap=false"],
    { cwd: cwd + "/packages/app", stdio: "inherit" },
  );
} finally {
  writeFileSync(picker, original);
}
