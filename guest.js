import fs from "node:fs";
import init from "sql.js";
import { storage } from "./storage.js";
function send(message) {
  process.stdout.write("@oc " + JSON.stringify(message) + "\n");
}
async function boot() {
  const SQL = await init({
    wasmBinary: fs.readFileSync("/runtime/sql-wasm.wasm"),
  });
  const path = process.env.HOME + "/opencode.sqlite";
  const config = JSON.parse(
    fs.readFileSync(
      process.env.HOME + "/.config/opencode/opencode.json",
      "utf8",
    ),
  );
  const db = new SQL.Database(
    fs.existsSync(path) ? fs.readFileSync(path) : undefined,
  );
  function save() {
    const fk = db.exec("PRAGMA foreign_keys")[0].values[0][0];
    const bytes = db.export();
    db.run("PRAGMA foreign_keys=" + fk);
    fs.writeFileSync(path + ".tmp", bytes);
    fs.renameSync(path + ".tmp", path);
  }
  send({ stage: "SQLite ready" });
  const { create } = await import("@opencode/sdk/workerd");
  const app = await create({
    config,
    models: { fetch: false, snapshot: false },
    storage: storage(db, () => app.alarm(), save),
  });
  send({ stage: "OpenCode ready" });
  const active = new Map();
  async function handle({ id, path, method, headers, body, cancel }) {
    if (cancel) return active.get(id)?.abort();
    const controller = new AbortController();
    active.set(id, controller);
    try {
      const response = await app.fetch(
        new Request("http://localhost" + path, {
          method,
          headers,
          body: body ? Buffer.from(body, "base64") : undefined,
          signal: controller.signal,
        }),
      );
      send({ id, status: response.status, headers: [...response.headers] });
      if (response.body)
        for await (const chunk of response.body)
          send({ id, data: Buffer.from(chunk).toString("base64") });
      send({ id, end: true });
    } catch (e) {
      send({ id, error: String(e) });
    } finally {
      active.delete(id);
    }
  }
  let pending = "";
  process.stdin.on("data", (chunk) => {
    pending += chunk.toString();
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) void handle(JSON.parse(line));
  });
}
boot().catch((e) => {
  console.error(String(e), e.cause || "");
  process.exitCode = 1;
});
