# Pi Wasmer

Run on Windows with Node 24, npm and desktop Chrome or Edge.

```powershell
git clone https://github.com/agegr/pi-web upstream
git -C upstream checkout d97a444e9fcde123a1fd7c3793ebacce3275a96c
npm.cmd ci --prefix upstream --ignore-scripts
npm.cmd ci
npm.cmd start
```

Open http://127.0.0.1:5173/ and wait for the Wasmer package list to finish. Use the temporary workspace or type `!mount` in the Pi composer to choose a trusted project. Mount before creating files. Reload to switch folders. Guest writes and deletions directly affect the selected directory. Avoid simultaneous edits to the same file. Guest code can access any provider keys configured in that guest.

The temporary workspace uses a fresh browser-private directory with best-effort cleanup on page exit. After selection, Wasmer workers and the explorer use the original `FileSystemDirectoryHandle` on demand. The Vite configuration exposes the SDK's experimental `storageHost` binding. Check this integration before upgrading the SDK. Renaming requires native browser support for `move()`. Unix timestamp updates are unsupported.

The operator supplies a separate WISP service at ws://127.0.0.1:4000/ or sets VITE_WISP_URL before starting Vite. Browser downloads from the Wasmer registry use normal HTTPS. Guest TCP uses WISP.

The UI uses upstream React components and the upstream in-page EventSource transport. The local adapter consumes Pi RPC events directly. No upstream Next server or host terminal is launched. The Wasmer package selection is in main.js. Sessions and credentials are temporary. Settings for host-only integrations, Git, plugins, and the standalone terminal panel are incomplete.

Run `node smoke.mjs` with the server running for the browser integration check. It uses a dedicated Chrome test profile under the temporary directory and browser storage for its workspace, and makes a guest curl request to example.com.

The loader in loader/ is adapted from wasmer.sh at ddbd6cda7ae1ddc7f744ae42225137c859e9b981. See loader/LICENSE.
