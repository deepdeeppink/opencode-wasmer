import {
  MockEventSource as Stream,
  setStreamResolver,
} from "./upstream/demo/mock/event-source";
import { computeSessionStats } from "./upstream/lib/session-stats";
import { projectTreeForResponse } from "./upstream/lib/project-tree";
import { workspace } from "./workspace.js";
const cwd = "/workspace";
// Pi Web's get_tools is a server-side command, absent from Pi 1.0 CLI RPC.
// Use the same tool list for the CLI and the web client's tool picker.
const toolDescriptions = {
  read: "Read a file",
  bash: "Run a shell command",
  edit: "Edit a file",
  write: "Write a file",
};
const tools = Object.entries(toolDescriptions).map(([name, description]) => ({
  name,
  description,
  active: true,
}));
const providers = ["openai", "anthropic", "google", "deepseek", "openrouter"];
const json = Response.json.bind(Response);
export async function connect(box) {
  const keys = {},
    sessions = new Map();
  let agent;
  const active = new Set();
  workspace.busy = () => active.size > 0;
  async function launch() {
    const proc = await box
      .command(
        box.refs.pi,
        [
          "--mode",
          "rpc",
          "--no-session",
          "--no-extensions",
          "--no-skills",
          "--tools",
          Object.keys(toolDescriptions).join(","),
        ],
        {
          cwd,
          env: Object.fromEntries(
            Object.entries(keys).map(([name, value]) => [
              (name === "google" ? "GEMINI" : name.toUpperCase()) + "_API_KEY",
              value,
            ]),
          ),
        },
      )
      .spawn({ stdin: "pipe" });
    const pending = new Map(),
      listeners = new Set(),
      queue = [];
    let failure;
    const send = (event) => {
      if (!listeners.size) queue.push(event);
      for (const listener of listeners) listener.send(event);
    };
    async function rpc(type, params = {}) {
      if (failure) throw failure;
      const id = crypto.randomUUID();
      const task = Promise.withResolvers();
      pending.set(id, task);
      await proc.stdin.write(JSON.stringify({ ...params, type, id }) + "\n");
      return task.promise;
    }
    void (async () => {
      for await (const chunk of proc.stderr)
        console.warn(new TextDecoder().decode(chunk));
    })();
    async function receive() {
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const bytes of proc.stdout) {
        buffer += decoder.decode(bytes, { stream: true });
        let end;
        while ((end = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          if (!line.startsWith("{")) continue;
          const e = JSON.parse(line);
          if (e.type === "response") {
            const task = pending.get(e.id);
            pending.delete(e.id);
            if (e.success) task?.resolve(e.data);
            else task?.reject(Error(e.error));
          } else {
            send(e);
            if (e.type === "agent_end") {
              active.delete(proc);
              send({ type: "agent_settled" });
            }
          }
        }
      }
      throw Error("Pi RPC stopped");
    }
    receive().catch((error) => {
      active.delete(proc);
      failure = error;
      for (const task of pending.values()) task.reject(error);
      send({ type: "error", error: error.message });
      void proc.kill().catch(() => {});
    });
    const state = await Promise.race([
      rpc("get_state"),
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("Pi startup timed out")), 90000),
      ),
    ]);
    return { rpc, proc, state, listeners, queue, send };
  }
  agent = await launch();
  setStreamResolver((url) => (source) => {
    const id = url.pathname.split("/")[3];
    const session = sessions.get(id);
    if (!session) return;
    session.listeners.add(source);
    source.send({
      type: "connected",
      sessionId: id,
      isStreaming: session.busy,
    });
    for (const event of session.queue.splice(0)) source.send(event);
    return () => session.listeners.delete(source);
  });
  window.EventSource = Stream;
  const original = window.fetch.bind(window);
  const listing = () => ({
    sessions: [...sessions.values()].map((s) => s.info),
    sessionListVersion: sessions.size,
    runningSessionIds: [...sessions.keys()],
    completionNotificationSuppressedSessionIds: [],
  });
  async function route(url, body, method) {
    const [, , area, id, sub] = url.pathname.split("/").map(decodeURIComponent);
    if (area === "auth" && id === "providers")
      return json({
        providers: [],
        oauthProviders: [],
        apiKeyProviders: providers.map((id) => ({
          id,
          displayName: id,
          configured: !!keys[id],
          supportsOAuth: false,
          modelCount: 0,
        })),
      });
    if (area === "auth" && id === "api-key" && providers.includes(sub)) {
      if (method === "DELETE") delete keys[sub];
      else if (body.apiKey) keys[sub] = body.apiKey;
      if (!sessions.size) await agent.proc.kill();
      agent = await launch();
      return json({ success: true, configured: !!keys[sub] });
    }
    if (area === "models-config" && method === "GET")
      return json({ providers: {} });
    if (area === "models") {
      const { models } = await agent.rpc("get_available_models");
      if (id === "enabled") {
        const groups = Object.entries(
          Object.groupBy(models, (m) => m.provider),
        ).map(([id, list]) => ({
          id,
          name: id,
          kind: "builtin",
          enabledCount: list.length,
          models: list.map((m) => ({
            id: m.id,
            name: m.name,
            ref: id + "/" + m.id,
            enabled: true,
          })),
        }));
        return json({
          providers: groups,
          allEnabled: true,
          patterns: null,
          stalePatterns: [],
          enabledTotal: models.length,
          availableTotal: models.length,
        });
      }
      return json({
        models: Object.fromEntries(
          models.map((m) => [m.provider + ":" + m.id, m.name]),
        ),
        modelList: models,
        defaultModel: models.length
          ? { provider: models[0].provider, modelId: models[0].id }
          : null,
        defaultThinkingLevel: "medium",
        thinkingLevels: {},
        thinkingLevelMaps: {},
        thinkingLevelPins: {},
      });
    }
    if (area === "home") return json({ home: cwd });
    if (area === "cwd" && id === "browse")
      return json({
        path: "/",
        parentPath: null,
        directories: [{ name: "workspace", path: cwd }],
      });
    if (area === "default-cwd" || area === "cwd")
      return json({
        success: true,
        cwd,
        projectRoot: cwd,
        projectKey: cwd,
        entries: [],
      });
    if (area === "project-trust")
      return json({ trusted: true, requiresTrust: false });
    if (area === "files" || area === "file-index") {
      while (workspace.pending) await workspace.pending;
    }
    if (area === "files" && id === "workspace" && method === "GET") {
      const path = decodeURIComponent(url.pathname.slice("/api/files".length));
      const relative = path.slice("/workspace/".length);
      if (path.includes("..") || path.includes("\\"))
        throw Error("Invalid path");
      if (url.searchParams.get("type") === "meta")
        return json({
          ...(await workspace.volume.request("stat", [relative])),
          language: "",
          mime: "text/plain",
          previewKind: null,
        });
      if (url.searchParams.get("type") === "download")
        return new Response(
          await (await workspace.volume.lookup(relative)).getFile(),
        );
      if (url.searchParams.get("type") === "read") {
        const text = await (
          await (await workspace.volume.lookup(relative)).getFile()
        ).text();
        const size = new TextEncoder().encode(text).length;
        return json({
          content: text,
          nextOffset: size,
          size,
          language: "",
          truncated: false,
        });
      }
      const entries = (await workspace.volume.list(relative, false)).map(
        (e) => ({
          ...e,
          path: path + "/" + e.name,
          isDir: e.kind === "directory",
          type: e.kind,
        }),
      );
      return json({ path, entries });
    }
    if (area === "file-index") {
      const files = (await workspace.volume.list("", false)).map(
        (entry) => entry.name,
      );
      const q = url.searchParams.get("q");
      return json(
        q
          ? {
              matches: files
                .filter((f) => f.includes(q))
                .map((path) => ({ path, name: path.split("/").pop() })),
            }
          : { files, truncated: files.length >= 5000 },
      );
    }
    if ((area === "sessions" && !id) || (area === "agent" && id === "running"))
      return json(listing());
    if (area === "agent" || area === "sessions") {
      let session = sessions.get(id);
      if (id === "new") {
        if ([...sessions.values()].includes(agent)) agent = await launch();
        session = agent;
        if (body.provider && body.modelId) await session.rpc("set_model", body);
        const state = await session.rpc("get_state");
        const sessionId = state.sessionId || crypto.randomUUID();
        session.info = {
          id: sessionId,
          projectRoot: cwd,
          projectKey: cwd,
          path: "",
          cwd,
          created: new Date().toISOString(),
          modified: new Date().toISOString(),
          firstMessage: body.message || "",
          messageCount: 0,
        };
        sessions.set(sessionId, session);
        session.state = state;
      }
      if (!session) return json({ running: false });
      if (sub === "lease") return json({ success: true, renewed: 1 });
      if (method === "GET") {
        const state = await session.rpc("get_state");
        const { messages } = await session.rpc("get_messages");
        if (area === "sessions" && sub !== "state") {
          const entries = messages.map((message, i) => ({
            message,
            type: "message",
            id: String(i),
            parentId: i ? String(i - 1) : null,
            timestamp: new Date(
              message.timestamp || session.info.created,
            ).toISOString(),
          }));
          const tree = entries.reduceRight(
            (children, entry) => [{ entry, children }],
            [],
          );
          const context = {
            messages,
            entryIds: entries.map((e) => e.id),
            oldestEntryId: entries[0]?.id ?? null,
            hasMore: false,
            thinkingLevel: state.thinkingLevel,
            model: state.model
              ? { provider: state.model.provider, modelId: state.model.id }
              : null,
          };
          session.info.messageCount = messages.length;
          return json({
            sessionId: id,
            filePath: "",
            info: session.info,
            context,
            tree: projectTreeForResponse(tree),
            leafId: entries.at(-1)?.id ?? null,
            stats: computeSessionStats(entries),
            totalActiveMs: 0,
            snapshotRevision: id + "-" + messages.length,
          });
        }
        return json({
          ...session.info,
          running: true,
          state: {
            queuedMessages: { steering: [], followUp: [] },
            extensionStatuses: [],
            extensionWidgets: [],
            ...state,
            messages,
          },
          entries: messages.map((message, i) => ({
            id: String(i),
            type: "message",
            message,
          })),
          messages,
        });
      }
      let data = null;
      if (body.type === "prompt" || body.type === "bash") {
        while (workspace.pending) await workspace.pending;
      }
      if (body.type === "get_tools") {
        data = tools;
      } else if (body.type === "prompt") {
        active.add(session.proc);
        session.busy = true;
        session
          .rpc("prompt", body)
          .then(
            () => session.send({ type: "prompt_done" }),
            (e) => {
              active.delete(session.proc);
              session.send({ type: "error", error: e.message });
            },
          )
          .finally(() => (session.busy = false));
      } else if (body.type && body.type !== "ensure_session") {
        if (body.type === "bash") {
          const token = Symbol();
          active.add(token);
          try {
            data = await session.rpc(body.type, body);
          } finally {
            active.delete(token);
          }
        } else data = await session.rpc(body.type, body);
      }
      const { model, thinkingLevel } = session.state;
      return json({
        success: true,
        data,
        sessionId: session.info.id,
        model: model && { provider: model.provider, modelId: model.id },
        thinkingLevel,
      });
    }
    return json(
      { error: "Unavailable in the browser sandbox" },
      { status: 404 },
    );
  }
  window.fetch = async (input, init) => {
    const url = new URL(input.url || input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/"))
      return original(input, init);
    try {
      const req = new Request(input, init);
      return await route(url, await req.json().catch(() => ({})), req.method);
    } catch (e) {
      return json(
        { error: e.message, accepted: false, code: "prompt_rejected" },
        { status: 400 },
      );
    }
  };
  history.replaceState(null, "", "/?cwd=/workspace");
}
