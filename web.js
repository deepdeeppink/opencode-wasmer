import { findWorkspaceFiles } from "./workspace-find.js";
import { PROJECT_ROOT } from "./projects.js";
import { workspace } from "./workspace.js";
import { installFile } from "./browser-storage.js";
export async function startWeb(box, onReady) {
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
    .command(box.refs.node, ["/runtime/guest.cjs"], { cwd: PROJECT_ROOT })
    .spawn({ stdin: "pipe", outputBytes: 16777216 });
  window.mountProject = async () => {
    if (workspace.pending) return null;
    try {
      return await workspace.attach();
    } catch (e) {
      if (!e.cancelled) alert(e.message);
      return null;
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
    if (request.method === "GET" && path.split("?")[0] === "/api/fs/find") {
      const directory = url.searchParams.get("location[directory]");
      if (directory?.startsWith(PROJECT_ROOT + "/")) {
        const relative = directory.slice(PROJECT_ROOT.length + 1);
        if (workspace.projects.mounts.get(relative.split("/")[0]))
          return findWorkspaceFiles(
            await workspace.volume.lookup(relative),
            url.searchParams,
            request.signal,
          );
      }
    }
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
        }
        if (m.stage === "OpenCode ready") {
          const frame = document.createElement("iframe");
          frame.title = "OpenCode";
          frame.style =
            "position:fixed;inset:0;width:100%;height:100%;border:0";
          frame.src = "/opencode/index.html";
          document.body.append(frame);
          document.querySelector(".boot-screen").style.display = "none";
          onReady();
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
