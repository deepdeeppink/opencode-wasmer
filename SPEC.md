# Pi in a browser with Wasmer

## Purpose and scope

This specification updates the startup order in [AGENTS.md](./AGENTS.md). Open the browser application, watch Wasmer prepare the runtime, and use [pi-web](https://github.com/agegr/pi-web) immediately with a temporary `/workspace`. Connecting a local project is optional. No host terminal, local language installation, or separately started agent process is required.

## Startup and user experience

| Phase | Required behavior | Completion condition |
| --- | --- | --- |
| Open | Check runtime capabilities and initialize Wasmer automatically. Do not request folder access. | The wasmer.sh loading screen appears. |
| Prepare | Show the SDK and each package by name, including dependencies reported by Wasmer. Show waiting, resolution, download progress, preparation and completion using actual SDK events. Use indeterminate progress when size is unknown. | Cached packages show as loaded. Required commands pass readiness checks. |
| Connect | Configure the operator-provided WISP transport, initialize Pi in an empty temporary `/workspace` and connect the UI. | The session can receive prompts and execute commands without a local folder. |
| Work | Open vanilla pi-web. Suggest `!mount` in the existing composer placeholder until a folder is connected. | The user can work in the sandbox or request access to a local project. |

Use the wasmer.sh loading list with a visible status during runtime checks and Pi initialization. On failure identify the affected step and offer a retry. Preserve upstream pi-web layout and controls. No extra splash, mounting button, toolbar, settings or permanent dashboard.

### Optional local command

- Submitting exactly `!mount` in the composer opens the browser directory picker during the user gesture, before any agent call. No model or credentials are required. Reserve this name only while the sandbox shell has no existing `mount` command.
- Handle this as a user command in the browser. Do not send it to the model. Agent tool calls and shell scripts cannot trigger the picker. Other shell commands keep their normal behavior.
- Call `showDirectoryPicker({mode: "readwrite"})` and retain the granted `FileSystemDirectoryHandle` for this page only. Cancellation or refusal leaves the current session unchanged. Browsers without a picker can still use the temporary workspace.
- Connect only to an empty, idle workspace. Never merge local files with temporary files or overwrite either on a failed mount. Allow one local folder per page visit. Report conflicts through pi-web notices.
- Switch the workspace root in one step after authorization. Commands submitted during selection wait for the outcome and must not run against the wrong folder. Tool metadata remains available. On success refresh the explorer and remove the hint. A new page starts with a fresh temporary directory. Run `!mount` again to reconnect.

## Runtime contracts

### Local folder and sandbox filesystem

- Map the **contents** of the chosen directory directly to `/workspace`. For example, selecting a folder named `demo` containing `src/main.py` makes the file available at `/workspace/src/main.py`.
- Start project commands in `/workspace`. Resolve relative paths for Pi file tools against the same directory. File tools and commands must see each other's completed writes.
- Use Wasmer's WASIX host filesystem bridge for `/workspace`. The explorer and guest processes resolve paths relative to the same `FileSystemDirectoryHandle`. Only the initial temporary workspace uses browser-private storage.
- Mounting must not traverse the selected directory, hash its contents, or copy files to Wasmer or browser storage. List individual directories on demand. Do not reconcile trees after tool calls or turns.
- Resolve each path component with `getDirectoryHandle` or `getFileHandle`. Read requested ranges from a fresh `getFile()` snapshot. External edits must be visible on the next read. Write directly with `createWritable()` and close the stream before acknowledging a write. Propagate permission, write and close failures. Unsupported operations must fail explicitly.
- Restrict local filesystem access to the authorized folder. Parent paths, absolute paths, and links must not expose other host files. The sandbox may have its own runtime directories outside `/workspace`.
- Keep runtime packages, caches, and application credentials outside the project folder. Do not upload the directory as part of mounting it. Model requests may include project content used by the agent.
- On loss of access, report the failure and stop affected operations. Never substitute an empty directory or claim a failed edit succeeded. A fresh visit always starts in a temporary workspace.

### Core packages and command execution

Provision a shell, common command-line utilities, Python, and Node.js inside Wasmer. Include any runtime dependencies required by the selected Pi integration. Define the package identifiers, versions, executable names, and startup checks in a reproducible manifest. Installation may reuse verified cached packages.

Use the following as the initial compatibility target for the broad command requirements in AGENTS.md.

| Capability | Representative checks from the default working directory |
| --- | --- |
| Shell and paths | `pwd` prints `/workspace`. A command can use quoting, pipes, and redirection. |
| Common utilities | `ls`, `cat`, `grep`, `mkdir`, `cp`, `mv`, and `rm` work on test fixtures. |
| Python | `python -c "print(6 * 7)"` prints `42`. Python can run a project script and edit a file. |
| Node.js | `node -e "console.log(6 * 7)"` prints `42`. Node can run a project script and read the Python edit. |

The command adapter must return output, errors, and exit status to Pi, support cancellation, and leave the session usable after a failed command. Never fall back to executing a command on the user's host or a remote shell. A successful package download alone does not establish runtime readiness.

### Pi harness and pi-web

- Start with the latest stable Pi coding agent harness available at implementation time. Record the tested harness version, pi-web revision, and Wasmer dependencies together so the build can be reproduced. Recheck compatibility on upgrades.
- Use the real harness for model requests, conversation state, and tool dispatch. Connect pi-web through an adapter if needed. Keep integration changes outside the visible interface.
- Support an end-to-end turn including streamed responses, tool calls, tool results, follow-up prompts, and interruption. Preserve upstream session and model controls. Route project reads, writes, edits, searches, and shell execution through the shared sandbox filesystem.
- Keep provider authentication separate from WISP configuration. Never place deployment secrets in the browser bundle, command output, or project files.

### Networking and deployment

The operator configures the WISP endpoint and any required server-side access controls before users open the app. Supply browser-safe connection information through deployment configuration. Apply it to the Wasmer network transport before network-dependent sandbox operations run.

Users must never enter a WISP URL, start a proxy, or troubleshoot server configuration to complete setup. Distinguish an unavailable transport from a provider authentication error. A failed network operation must report failure without silently switching to an unconfigured endpoint.

## Failure and recovery

Use browser-native prompts or existing Wasmer and pi-web error surfaces. Keep messages actionable and avoid adding permanent UI.

| Condition | Expected outcome |
| --- | --- |
| Required browser feature unavailable | Explain the missing capability before asking for a folder. Do not proceed with an unusable mount. |
| Folder selection canceled or permission denied | Leave the project untouched and allow selection again. |
| Package installation or readiness check fails | Identify the failed step, withhold the ready session, and allow retry without modifying project files. |
| WISP unavailable | Report the affected network operation. Allow retry after service recovery without asking for endpoint details. |
| Provider credentials missing or rejected | Use the upstream authentication flow and preserve the selected workspace while the user resolves it. |
| Tool exits unsuccessfully or is interrupted | Deliver the failure or cancellation to Pi and allow the next turn. |
| Folder permission revoked mid-session | Stop affected file operations and require renewed permission before resuming them. |

## Acceptance tests

Run these checks in a supported browser with a disposable local project, a sibling directory containing a sentinel file, and an operator-configured WISP service. Use a configured model for the live agent test.

1. **Cold start.** Clear application caches. Open the app. Check component names and download progress, then verify pi-web opens without permission prompts. Run `!pwd`, cancel `!mount`, then retry and choose the project. Verify the explorer refreshes and `!cat input.txt` reads the local file. Repeat with cached packages.
2. **Live agent turn.** Put `input.txt` containing `21` in the project. Ask Pi to read it, write and run a Python script that doubles the number into `result.txt`, and verify the result with Node.js. Confirm actual tool calls, streamed feedback, and a final answer of `42`. Ask a follow-up that uses the previous result.
3. **Persistence and isolation.** Confirm the script and result on the host. Reload, run `!mount`, select the same folder, and read the result again. Select a different folder on another fresh visit. Verify that the previous project and the sibling sentinel are inaccessible through both Pi file tools and sandbox commands.
4. **Command behavior.** Run the compatibility checks above. Run a command that writes to stderr and exits with status 7. Interrupt a long-running command. Verify that Pi receives the correct outcomes and can run another command.
5. **Recovery.** Simulate denied access, a failed package download, revoked folder permission, and an unavailable WISP service separately. Verify the corresponding recovery behavior and that existing files remain intact.
6. **Interface and configuration.** Compare the running session with the selected upstream pi-web revision. Confirm no added controls or branding. Change the WISP endpoint through deployment configuration and verify a sandbox network request uses the new service without user input.

7. **Direct access.** Verify that mounting opens no project files. Change a nested file outside Wasmer and read its new value through Bash, Python and the explorer without remounting. Verify a guest write through the original directory handle before another command runs. Check that unrelated subdirectories are untouched.

## Proposed implementation order

1. Prove the highest-risk integrations in a browser. Demonstrate writable local mounting, Python and Node execution against the same file, and a sandbox network request via WISP.
2. Establish the Pi harness and pi-web connection with one streamed turn and one real sandbox tool call. Verify cancellation before expanding tool coverage.
3. Integrate automatic provisioning, readiness checks, recovery and the optional post-startup mount command. Run the acceptance tests on cold and cached starts.

## Decisions to resolve during implementation

- Which browsers and deployment headers support the chosen Wasmer runtime and writable directory adapter? How will concurrent host edits and sandbox writes be handled?
- Which package sources and versions satisfy the command checks? What additional utilities does the selected harness need?
- Where will the harness run, and which pi-web transport or adapter will carry session events and tool requests? All project commands must still execute inside Wasmer.
- Which model providers and authentication flows will be supported? How will credentials and session history persist across reloads, if at all?
- How will the operator supply WISP configuration, and which network operations depend on it? Define connection timeouts and retry behavior for the selected transport.
