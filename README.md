# Wasmer Terminal with Pi

For the portable Linux/amd64 image, see [offline deployment](OFFLINE.md). To rebuild on a connected machine with Node 24, run `npm ci`, `npm run prefetch`, `npm run build:offline` and `docker build --platform linux/amd64 -t pi-wasmer:offline-1 .`. The prefetch step downloads only the artifacts pinned in `wasmer-lock.json`. Run `node offline-check.mjs` to test the static bundle in Chrome with external requests blocked, or set `TEST_ORIGIN=http://127.0.0.1:8080` to test the running container.

For Kubernetes, see [WISP deployment and access rules](OFFLINE.md). Build the WISP image after npm ci with `docker build --platform linux/amd64 -f wisp/Dockerfile -t deepdeeppink/pi-wasmer-wisp:v0.1.9 .`. Tag the offline application image `deepdeeppink/pi-wasmer:v0.1.9`. Run `node offline-check.mjs --wisp` for the local browser integration test.

The browser uses [Rio](https://github.com/raphamorim/rio) through [rioterm](https://github.com/raphamorim/riotermjs), with the librio WebAssembly core and DOM renderer. [OpenMono v1.002](https://github.com/anomalyco/openmono/releases/tag/v1.002) ships locally in regular, bold, italic and bold italic. Bash and Pi run inside Wasmer. The terminal fits the window automatically.

Use Node.js 24 and desktop Chrome or Edge. Start the operator-provided WISP server at `ws://127.0.0.1:4000/` or set `VITE_WISP_URL` before starting Vite.

```sh
npm ci
npm start
```

Open http://127.0.0.1:5173/ and wait for the Wasmer packages. Bash opens in an empty temporary `/workspace` and runs `~/.bashrc` after defining the terminal commands. The default file starts Pi. Use `!mount` in Pi or `/quit` to return to Bash. Comment out the `pi` line in `/pi/home/.bashrc` to start in Bash. Existing files are preserved, including empty ones.

| Command | Where | Effect |
| --- | --- | --- |
| `mount` | Bash | Choose a writable local folder for `/workspace` |
| `clear` | Bash | Clear the screen and scrollback |
| `pi` | Bash | Open the interactive agent in the current directory |
| `pi list` | Bash | List installed Pi extensions |
| `pi config` | Bash | Toggle global resources in `/pi/settings.json`. Tab switches to the project's `.pi/settings.json` |
| `pi install npm:<package>` | Bash | Install a trusted package |
| `!mount` | Pi | Connect or switch a writable local folder |
| `/login` | Pi | Configure a provider |
| `/quit` | Pi | Return to the same Bash session |
| `reboot` / `!reboot` | Bash / Pi | Reload the page. Keeps `/pi`, clears temporary files and disconnects the local folder. |
| `exit` | Bash | End the shell. Press Enter to open another |

The first mount requires an empty temporary workspace. Repeat `mount` in Bash or `!mount` in Pi to change projects without reloading. Cancelling or denying access leaves the current folder connected. A successful switch closes previous project handles. Changes and deletions directly affect the selected folder. Pi keeps the current conversation. Reconnect after refreshing the page.

## Browser storage

The browser stores `/pi` in its Origin Private File System. Global settings, credentials and model definitions live in `/pi/settings.json`, `/pi/auth.json` and `/pi/models.json`. Pi uses `/pi/npm` for packages and `/pi/home` for home files. The app refreshes `/pi/runtime` and `/pi/pi-pnpm.sh` during boot.

Use the same browser profile, scheme, hostname and port. Clearing site data removes these files. The browser may decline persistent storage. Only run trusted code and extensions, as they can read credentials and edit mounted files.

## Wasmer compatibility

Guest Node.js prefers IPv4 and loads the public GlobalSign Root CA R3 from `/pi/runtime/trusted-ca.pem` via `NODE_EXTRA_CA_CERTS`. Vite packages the Windows-exported `globalsign-r3.pem` into the guest runtime. The file contains no private key. The regular Node trust store and hostname verification remain active.

Run `node tls-check.mjs` with Vite and WISP running to verify the additional root fingerprint and an unauthenticated HTTPS HEAD request from guest Node.js to Yandex. A 401 or 405 response still confirms TLS connectivity.

Pi runs in a separate guest PTY because nested package operations under interactive WASIX Bash can fail. The pnpm wrapper stages dependencies in guest `/tmp` and streams regular files to the browser mount. Packages requiring symlinks are unsupported. Automatic TUI package update checks are disabled because pnpm can crash a Wasmer worker during startup.

## Tests

Run `npm test` for filesystem tests. With Vite and WISP running, use `node tui.mjs --openai-compatible` for Bash, mounting and manual Pi startup with a dummy model. Use `node tui.mjs --mount-in-pi` to test the Pi picker. Run `node persistence.mjs` to install a sample npm extension and check persistence across Chrome restarts. These tests use disposable profiles.
