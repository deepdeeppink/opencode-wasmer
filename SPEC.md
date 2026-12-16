# OpenCode Web

- Show Wasmer package progress and retry before opening the full-window upstream web app. Never start an interactive shell.
- Run the OpenCode SDK inside Wasmer Edge.js. Use the workerd profile with SQLite WASM and the guest's filesystem and process spawner. Do not start a host agent.
- Load Python, Edge.js, grep and ripgrep. Bash and coreutils are transitive dependencies. Keep operator-configured WISP.
- Bridge same-origin API fetches and streaming responses over guest stdio. Keep the upstream client pinned and check patch markers during builds.
- Use FileSystemDirectoryHandle for the project at /workspace. Mount a dedicated per-login OPFS volume at /home, set HOME to /home/<user> and mount guest code read-only at /runtime. Keep a compressed localStorage backup when space permits. Require a server bootstrap before starting the guest. Never load legacy Pi settings or a startup script.
