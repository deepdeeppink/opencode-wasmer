This repository runs a browser terminal with Wasmer and the Pi coding agent.

- Keep the Wasmer package progress screen and a full-window terminal.
- Start interactive Bash in /workspace. Only run Pi when the user requests it.
- Support mount in Bash and !mount in Pi through FileSystemDirectoryHandle.
- Persist /pi in origin-private browser storage. Keep the project directory separate.
- Run shell, Python and Node commands in Wasmer. The operator configures WISP.
- Follow SPEC.md and keep the terminal free of additional UI elements.
