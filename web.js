import { mountTrace, failure } from "./mount-trace.js";
import { findWorkspaceFiles } from "./workspace-find.js";
import { workspace } from "./workspace.js";
import { installFile } from "./browser-storage.js";
export async function startWeb(box) {
  const detail = document.querySelector("#boot-detail");
  await Promise.all(
    ["sql-wasm.wasm", "guest.cjs"].map(async (name) => {
      const res = await fetch("/sdk/" + name);
      if (!res.ok) throw Error(name + " HTTP " + res.status);
      await installFile(
        workspace.runtime.root,
        name,
        new Uint8Array(await res.arrayBuffer()),
      );
    }),
  );
  detail.textContent = "Starting OpenCode…";
  const proc = await box
    .command(box.refs.node, ["/runtime/guest.cjs"], { cwd: "/workspace" })
    .spawn({ stdin: "pipe", outputBytes: 16777216 });
  const status = document.createElement("button");
  status.style.cssText =
    "position:fixed;top:0;left:0;width:100%;height:28px;border:0;background:#fff2cf;color:#694300;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis";
  status.textContent =
    "/workspace · Временная папка — подключить папку компьютера";
  status.onclick = () => void window.mountProject("status");
  console.log("[mount] init", { target: "/workspace", temporary: true });
  let verified = false;
  window.mountProject = async (source = "OpenCode") => {
    const log = mountTrace();
    log("start", {
      source,
      secure: isSecureContext,
      picker: typeof window.showDirectoryPicker,
      activation: navigator.userActivation?.isActive,
      visible: document.visibilityState,
      isolated: crossOriginIsolated,
      mounted: !!workspace.mounted,
      verified,
      busy: !!workspace.trace,
      pendingRequests: pending.size,
    });
    if (workspace.trace) {
      log("busy");
      log.stop();
      return null;
    }
    workspace.trace = log;
    try {
      if (!workspace.mounted) await workspace.attach(log);
      if (verified) {
        log("reuse", { folder: workspace.name });
        return "/workspace";
      }
      status.textContent =
        workspace.name + " · Проверяем /workspace в OpenCode…";
      const names = new Set();
      log("browser.list.start", { folder: workspace.name });
      let directories = 0;
      for await (const [name, handle] of workspace.volume.root) {
        names.add(name);
        if (handle.kind === "directory") directories++;
        if (names.size % 1000 === 0)
          log("browser.list.progress", { count: names.size });
      }
      log("browser.list.done", {
        count: names.size,
        directories,
        files: names.size - directories,
        sample: Array.from(names).slice(0, 50),
      });
      log("opencode.list.start", {
        endpoint: "/api/fs/list",
        directory: "/workspace",
        timeoutMs: 20000,
        pendingRequests: pending.size,
      });
      const response = await window.guestFetch(
        new Request(
          location.origin +
            "/api/fs/list?path=.&location%5Bdirectory%5D=%2Fworkspace",
          { signal: AbortSignal.timeout(20000) },
        ),
      );
      log("opencode.list.headers", {
        status: response.status,
        contentType: response.headers.get("content-type"),
      });
      if (!response.ok) throw Error("OpenCode HTTP " + response.status);
      const { data, location: resolved } = await response.json();
      const paths = new Set(data.map((e) => e.path));
      const missing = Array.from(names).filter((n) => !paths.has(n));
      const extra = Array.from(paths).filter((n) => !names.has(n));
      log("compare", {
        directory: resolved?.directory,
        browser: names.size,
        opencode: data.length,
        matched: names.size - missing.length,
        missing: missing.length,
        extra: extra.length,
        missingSample: missing.slice(0, 50),
        extraSample: extra.slice(0, 50),
      });
      const visible = data.filter((entry) => names.has(entry.path));
      if (names.size && !visible.length)
        throw Error("OpenCode не видит содержимое выбранной папки");
      verified = true;
      log("verified", {
        folder: workspace.name,
        target: "/workspace",
        exactMatch: !missing.length && !extra.length,
      });
      status.style.background = "#def5e6";
      status.style.color = "#135834";
      status.textContent =
        workspace.name +
        " → /workspace · Объектов при подключении: " +
        visible.length;
      status.title = "Показать текущее содержимое папки на диске";
      status.onclick = async () => {
        try {
          const entries = [];
          for await (const [name, handle] of workspace.volume.root) {
            entries.push(name + (handle.kind === "directory" ? "/" : ""));
            if (entries.length > 50) break;
          }
          alert(
            workspace.name +
              "\n" +
              (entries.slice(0, 50).join("\n") || "Папка пуста") +
              (entries.length > 50 ? "\n…" : ""),
          );
        } catch (e) {
          alert(e.message);
        }
      };
      return "/workspace";
    } catch (e) {
      log(e.cancelled ? "cancelled" : "failed", failure(e));
      log.stop();
      if (workspace.mounted)
        status.textContent =
          workspace.name +
          " · Подключение не подтверждено — повторить проверку";
      if (!e.cancelled) alert(e.message);
      return null;
    } finally {
      log.stop();
      workspace.trace = null;
      log("end", { mounted: !!workspace.mounted, verified });
    }
  };
  let info;
  let serial = 0,
    queue = Promise.resolve();
  const pending = new Map();
  function send(message) {
    queue = queue.then(() => proc.stdin.write(JSON.stringify(message) + "\n"));
    return queue;
  }
  window.guestFetch = async (request) => {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/opencode\//, "/") + url.search;
    if (url.origin !== location.origin || !path.startsWith("/api/"))
      throw Error("Invalid API path");
    if (
      request.method === "GET" &&
      workspace.mounted &&
      path.split("?")[0] === "/api/fs/find" &&
      (url.searchParams.get("location[directory]") ?? "/workspace") ===
        "/workspace"
    )
      return findWorkspaceFiles(
        workspace.volume.root,
        url.searchParams,
        request.signal,
      );
    // Server capabilities are fixed for the lifetime of this guest.
    const isInfo = request.method === "GET" && path === "/api/info";
    if (isInfo && info) return Response.json(info);
    const id = ++serial;
    const body = request.body
      ? new Uint8Array(await request.arrayBuffer()).toBase64()
      : null;
    const response = await new Promise((resolve, reject) => {
      let stream;
      const abort = () => {
        pending.delete(id);
        void send({ id, cancel: true });
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (request.signal.aborted) return abort();
      request.signal.addEventListener("abort", abort, { once: true });
      pending.set(id, (m) => {
        if (m.status) {
          const content =
            [204, 205, 304].includes(m.status) || request.method === "HEAD"
              ? null
              : new ReadableStream({
                  start(c) {
                    stream = c;
                  },
                  cancel: abort,
                });
          resolve(
            new Response(content, { status: m.status, headers: m.headers }),
          );
        }
        if (m.data) stream?.enqueue(Uint8Array.fromBase64(m.data));
        if (m.end || m.error) {
          pending.delete(id);
          request.signal.removeEventListener("abort", abort);
          if (m.error) {
            const e = Error(m.error);
            stream?.error(e);
            reject(e);
          } else stream?.close();
        }
      });
      send({
        id,
        path,
        method: request.method,
        headers: [...request.headers],
        body,
      }).catch(reject);
    });
    if (isInfo && response.ok) {
      info = await response.json();
      return Response.json(info);
    }
    return response;
  };
  let stderr = "";
  async function pump(source, onText) {
    const decoder = new TextDecoder();
    for await (const chunk of source)
      onText(decoder.decode(chunk, { stream: true }));
  }
  let buf = "";
  await Promise.all([
    proc.wait({ check: false }),
    pump(proc.stderr, (s) => {
      stderr = (stderr + s).slice(-4096);
      console.error(s.slice(-600));
    }),
    pump(proc.stdout, (s) => {
      buf += s;
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("@oc ")) continue;
        const m = JSON.parse(line.slice(4));
        if (m.stage) {
          detail.textContent = m.stage;
          console.log(m.stage);
        }
        if (m.stage === "OpenCode ready") {
          const frame = document.createElement("iframe");
          frame.title = "OpenCode";
          frame.style =
            "position:fixed;inset:28px 0 0;width:100%;height:calc(100% - 28px);border:0";
          frame.src = "/opencode/index.html";
          document.body.append(status, frame);
          document.querySelector(".boot-screen").style.display = "none";
        }
        pending.get(m.id)?.(m);
      }
    }),
  ]);
  for (const receive of pending.values()) receive({ error: "Guest stopped" });
  document.querySelector("iframe")?.remove();
  document.querySelector(".boot-screen").style.display = "";
  throw Error(stderr.slice(-450) || "OpenCode stopped");
}
