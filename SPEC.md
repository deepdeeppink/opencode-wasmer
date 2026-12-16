# Wasmer Terminal

## Startup

- The portable Docker build serves the SDK, Pi, ten locked WebC packages and their metadata from the application origin. No external registry fallback is allowed. Check hashes before packaging and verify a cold start with external requests blocked. Disable automatic Pi network activity in this build. Exclude machine-specific CA files and personal provider defaults.

- Serve a cross-origin isolated application with a Wasmer-style package progress screen and retry on failure. Load Bash, Python, Node.js, curl, grep, ripgrep, sed, findutils and fd. Prepare the Pi CLI files without executing Pi.
- Open a full-window Rio terminal with interactive Bash in `/workspace`. Load OpenMono before measuring the grid. Focus the terminal and forward keyboard input, output and terminal resizing through the Wasmer PTY. Show no other application controls.
- Standalone builds use VITE_WISP_URL, defaulting to ws://127.0.0.1:4000/. Kubernetes overrides /sdk/network.json at runtime. Serve Pi and WISP on separate HTTPS origins over 443. Use /wisp/ for the WebSocket and /wisp/dns for DNS-JSON. Enforce destination rules from wisp-access.yaml on the server. Default to all TCP destinations inside the trusted deployment.
- Load the public GlobalSign Root CA R3 from the managed runtime through `NODE_EXTRA_CA_CERTS` before guest Node.js starts. Prefer IPv4 for Node DNS lookups. Preserve normal TLS and hostname checks.

## Shell and Pi

- After package loading, type `Wake up, Neo...` and `Follow the white rabbit...` in cyan (#6EE6FF) on black, starting at column one of the first two Rio rows. Erase in reverse, one character at a time. Type `Hints:` in cyan, then `mount   Подключить папку к /workspace` and `Завершение загрузки...` in #edebed. Prepare the sandbox and launch Bash with its configured Pi session concurrently with the greeting. Buffer visible guest output until the greeting finishes or is skipped. Play once per page. Enter, Space, Escape or a click skips the animation. Respect reduced motion.
- Support `clear` and standalone `mount` even when the Wasmer image lacks these commands. Preserve existing shell commands of the same name.
- Interactive `reboot` in Bash or `!reboot` in Pi reloads the current browser page. Keep persistent `/pi` and restart with a fresh temporary workspace. Never reboot the host.
- Source `/pi/home/.bashrc` once after installing the interactive terminal commands. Seed it with `pi` only if missing. Preserve user edits, including an empty file. Pass the current directory and command arguments. Keep Bash alive until Pi exits, restore terminal input and dimensions, and report the process status to Bash. After `exit`, Enter opens a new Bash session.
- Support `!mount` inside Pi, CLI package management and ordinary agent shell tools. Skip the automatic package update probe that triggers a failing synchronous npm subprocess under WASIX.
- Bundle Pi, its runtime dependencies and Rio (rioterm with librio WASM) from locked npm dependencies. Include the four local OpenMono faces and OFL license. Run all guest commands in Wasmer.
- Send a standalone Backspace as BS to the shell PTY so interactive Python erases the previous character. Preserve Pi keyboard sequences on its own PTY.

## Filesystems

- Start every page with a fresh temporary browser-private workspace. Use best-effort cleanup on page exit. Request read/write folder access only after a mount command. Leave the workspace unchanged on cancellation, denial or failure.
- Require an empty temporary workspace only on first mount. Repeat `mount` or `!mount` to replace the active `FileSystemDirectoryHandle` after write access is granted. Serialize the switch with guest I/O, invalidate old project descriptors and keep `/pi` intact. Resolve paths on demand. Never copy or synchronize the project tree.
- Keep `PI_CODING_AGENT_DIR=/pi` and `HOME=/pi/home` on a separate persistent OPFS mount scoped to the browser profile and origin. Retain settings, credentials, models, packages and session files across reloads. Create defaults only when missing. Serialize runtime refreshes across tabs. Package installation may stage files in temporary guest storage.
- Treat selected folders, extensions and guest processes as trusted. They may access stored credentials. Clearing site storage removes saved state.

## Acceptance

1. A fresh profile opens Pi. Verify `/quit` returns to Bash and editing `~/.bashrc` can disable autostart on reload. Verify arithmetic, `clear`, terminal resizing and a writable folder mount.
2. Run `pi list`, then `pi`. Read a mounted file using a Pi shell command. Verify `/quit` returns to the original Bash and preserves its variables. Repeat with `!mount` inside Pi.
3. Install an unpinned package and restart Chrome. Verify an empty temporary workspace, retained agent files and responsive Pi keyboard input before and after a package listing.
