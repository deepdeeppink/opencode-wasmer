import test from "node:test";
import assert from "node:assert/strict";
import { application } from "./server.mjs";
import { once } from "node:events";
import { resolve } from "node:path";
test("wasmer web server uses runtime origin and defaults to user", async (t) => {
  const env = {
    APP_TITLE: "Тест OpenCode",
    WISPER_ORIGIN: "https://wisp.example.org",
    BOOTSTRAP_DIR: resolve("bootstrap.example"),
  };
  assert.throws(() => application({ ...env, WISPER_ORIGIN: "file:///tmp" }));
  const app = application(env, resolve("loader"));
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => app.close());
  const url = "http://127.0.0.1:" + app.address().port;
  assert.deepEqual(await (await fetch(url + "/sdk/network.json")).json(), {
    wispOrigin: env.WISPER_ORIGIN,
  });
  assert.equal(
    (await (await fetch(url + "/bootstrap.json")).json()).login,
    "user",
  );
  assert.equal((await fetch(url + "/%2e%2e%2fserver.mjs")).status, 404);
  assert.equal(
    (await (await fetch(url + "/bootstrap.json")).json()).title,
    env.APP_TITLE,
  );
  const css = await fetch(url + "/loading.css");
  assert.equal(css.status, 200);
  assert.equal(css.headers.get("cross-origin-embedder-policy"), "require-corp");
});
