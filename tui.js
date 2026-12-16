import { playGreeting } from "./greeting.js";
import { relayOutput } from "./terminal-output.js";
import { open, defaultTheme } from "rioterm";
import "./tui.css";
import { workspace } from "./workspace.js";

export async function startTerminal(prepareSandbox) {
  let box;
  const root = document.querySelector("#root");
  // Keep the terminal handshake per-process even when tabs share /pi.
  const token = crypto.randomUUID();
  root.className = "pi-terminal";
  // Rio measures cells when opening, before it draws the first row.
  await document.fonts.load('16px "OpenMono"', "0Я");
  const {
    terminal: term,
    renderer,
    focus,
  } = await open(root, {
    renderer: "dom",
    fontFamily: '"OpenMono", "Cascadia Mono", monospace',
    fontSize: 16,
    lineHeight: 1.25,
    theme: {
      ...defaultTheme,
      background: "#0c0c12",
      foreground: "#f4f2f8",
      cursor: "#6EE6FF",
      black: "#0c0c12",
      red: "#F6A07D",
      green: "#5ee6a8",
      yellow: "#facc6b",
      blue: "#81aefc",
      magenta: "#c4a7ff",
      cyan: "#67e8f9",
      white: "#f4f2f8",
    },
    fit: false,
    scrollback: 5000,
  });
  renderer.element.classList.add("term-grid");
  term.onData(queueInput);
  // Browser text input without a keydown (IME, mobile keyboards).
  root.addEventListener("input", (event) => {
    if (event.isComposing || !(event.target instanceof HTMLTextAreaElement))
      return;
    if (event.target.value) term.input(event.target.value);
    event.target.value = "";
  });
  let intro;
  // Process OSC commands immediately so Bash can launch Pi during the intro.
  // Only delay the visible output, preserving the original stream order.
  let pendingOutput = "";
  function write(text) {
    if (!intro) return term.write(text);
    pendingOutput += text;
    if (pendingOutput.length > 1024 * 1024) intro.abort();
  }
  const writeln = (text) => write(text + "\r\n");
  let proc,
    shell,
    busy = false,
    input = Promise.resolve();
  const error = (e) => writeln("\r\n" + e.message);
  async function mount(id) {
    let result;
    try {
      if (!navigator.userActivation.isActive)
        throw Error("Enter mount in Bash or !mount in Pi.");
      const message = await workspace.attach();
      result = {
        output: message.replace(/[\x00-\x1f\x7f-\x9f]/g, " "),
        exitCode: 0,
        cancelled: false,
      };
    } catch (e) {
      const cancelled = e.cancelled === true;
      result = {
        output: e.message.replace(/[\x00-\x1f\x7f-\x9f]/g, " "),
        exitCode: 1,
        cancelled,
      };
    }
    if (!id) {
      writeln(result.output);
      return result.exitCode;
    }
    const reply = await workspace.agent.root.getFileHandle("mount-" + id, {
      create: true,
    });
    const stream = await reply.createWritable();
    await stream.write(JSON.stringify(result));
    await stream.close();
    focus();
  }
  // Nested package operations fail under the WASIX Bash PTY. Give Pi its
  // own PTY while the foreground Bash function waits for its exit status.
  const request = "args-" + token;
  const env = {
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    PI_MOUNT_TOKEN: token,
  };
  const options = () => ({
    terminal: { columns: term.options.cols, rows: term.options.rows },
    outputBytes: 1024 * 1024,
  });
  async function foreground(kind) {
    busy = true;
    let status = 1;
    try {
      if (kind === "mount") {
        status = await mount();
      } else {
        const dir = workspace.agent.root;
        const file = await (await dir.getFileHandle(request)).getFile();
        const [cwd, ...args] = (await file.text()).split("\0");
        await dir.removeEntry(request);
        if (args.pop() !== "" || !cwd.startsWith("/"))
          throw Error("Invalid Pi command");
        if (!args.length) args.push("-e", "/pi/runtime/tui-mount.mjs");
        performance.mark("pi-spawn");
        proc = await box.pi(args, { cwd, env }).spawn(options());
        const [out] = await Promise.all([
          proc.wait({ check: false }),
          pump(proc.stdout),
          pump(proc.stderr),
        ]);
        status = out.exitCode;
      }
    } catch (e) {
      error(e);
    } finally {
      proc = shell;
      shell.resizeTerminal(term.options.cols, term.options.rows);
      await shell.stdin.write(status + "\n");
      busy = false;
      focus();
    }
  }
  function handleRequest(data) {
    if (data === "reboot;" + token) {
      // Avoid reload loops if a startup script invokes reboot.
      if (navigator.userActivation.isActive) window.location.reload();
      else writeln("Enter reboot in Bash or !reboot in Pi.");
      return true;
    }
    const [kind, secret, id] = data.split(";");
    if (secret !== token) return false;
    if (!id && !busy && (kind === "mount" || kind === "pi")) {
      void foreground(kind).catch(error);
      return true;
    }
    if (kind !== "mount" || !/^[a-f0-9-]{36}$/.test(id)) return false;
    void mount(id).catch(error);
    return true;
  }
  function queueInput(data) {
    if (intro) {
      if (data.length === 1 && [13, 32, 27].includes(data[0])) intro.abort();
      return;
    }
    input = input
      .then(async () => {
        if (busy && proc === shell) return;
        if (proc) {
          // WASIX canonical input (including Python) erases with BS, not DEL.
          const erase = proc === shell && data.length === 1 && data[0] === 127;
          await proc.stdin.write(erase ? "\b" : data);
        } else if (data.length === 1 && data[0] === 13) {
          term.write("\x1bc\x1b[3J");
          await launch();
        }
      })
      .catch(error);
  }
  async function pump(stream) {
    await relayOutput(stream, write, handleRequest);
  }
  async function launch() {
    const init = `unset PROMPT_COMMAND
if ! type clear >/dev/null 2>&1; then
  clear() { printf '\\033[H\\033[2J\\033[3J'; }
fi
pi() {
  local reply
  printf '%s\\0' "$PWD" "$@" > /pi/${request} || return 1
  IFS= read -rs -p $'\\033]777;pi;${token}\\007' reply || return 1
  return "$reply"
}
if ! type mount >/dev/null 2>&1; then
  mount() {
    if (( $# )); then echo 'Usage: mount' >&2; return 2; fi
    local reply
    IFS= read -rs -p $'\\033]777;mount;${token}\\007' reply && [[ "$reply" == 0 ]] || return 1
    if [[ "$PWD" == /workspace/* ]]; then cd /workspace; fi
  }
fi
reboot() {
  if (( $# )); then echo 'Usage: reboot' >&2; return 2; fi
  printf '\\033]777;reboot;${token}\\007'
}
# Source once, after installing the browser's foreground commands.
if [[ -f "$HOME/.bashrc" ]]; then . "$HOME/.bashrc"; fi`;
    proc = shell = await box
      .command(box.refs.bash, ["--noprofile", "--norc", "-i"], {
        cwd: "/workspace",
        env: {
          ...env,
          PROMPT_COMMAND: init,
          PS1: "\\w $ ",
          HISTFILE: "/dev/null",
        },
      })
      .spawn(options());
    focus();
    Promise.all([
      proc.wait({ check: false }),
      pump(proc.stdout),
      pump(proc.stderr),
    ])
      .then(([out]) => writeln("\r\nBash exited (" + out.exitCode + ")"))
      .catch(error)
      .finally(() => {
        proc = null;
        write("\x1b[?1049l\x1b[?25h\r\nPress Enter to restart Bash.");
      });
  }
  function fit() {
    const { cols, rows } = term.options;
    renderer.fit(root.clientWidth, root.clientHeight);
    if (proc && (cols !== term.options.cols || rows !== term.options.rows))
      proc.resizeTerminal(term.options.cols, term.options.rows);
  }
  fit();
  new ResizeObserver(fit).observe(root);
  intro = new AbortController();
  const skip = () => intro.abort();
  root.addEventListener("pointerdown", skip);
  document.body.classList.add("intro");
  try {
    performance.mark("intro-start");
    await Promise.all([
      playGreeting(
        term,
        intro.signal,
        matchMedia("(prefers-reduced-motion: reduce)").matches,
      ).then(() => performance.mark("intro-end")),
      prepareSandbox().then((sandbox) => {
        box = sandbox;
        return launch();
      }),
    ]);
    return box;
  } finally {
    intro.abort();
    root.removeEventListener("pointerdown", skip);
    document.body.classList.remove("intro");
    intro = null;
    if (pendingOutput) term.write(pendingOutput);
    pendingOutput = "";
  }
}
