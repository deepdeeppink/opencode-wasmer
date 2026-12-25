# OpenCode Web

- Show Wasmer package progress and retry before opening the full-window upstream web app. Never start an interactive shell.
- Run the OpenCode SDK inside Wasmer Edge.js. Use the workerd profile with SQLite WASM and the guest's filesystem and process spawner. Do not start a host agent.
- Load Python, Edge.js, grep and ripgrep. Bash and coreutils are transitive dependencies. Keep operator-configured WISP.
- Bridge same-origin API fetches and streaming responses over guest stdio. Keep the upstream client pinned and check patch markers during builds.
- Keep /mnt temporary and mount each selected FileSystemDirectoryHandle at a distinct /mnt/<name>. Remember paths per login across reloads, match folders by isSameEntry and only mount after explicit selection. Keep other projects and open files accessible when adding a folder.
- Mount a dedicated per-login OPFS volume at /home, set HOME to /home/<user> and mount guest code read-only at /runtime. Keep a compressed localStorage backup when space permits. Require a server bootstrap before starting the guest.
