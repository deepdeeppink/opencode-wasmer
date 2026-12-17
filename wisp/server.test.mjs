import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { WebSocket } from "ws";
import { policy } from "./access.mjs";
import { createGateway } from "./server.mjs";

test("WISP access applies per destination, including DNS results", async () => {
  const open = policy({ allow: [{ host: "*", ports: "*" }], deny: [] });
  assert.ok(open.permits("internal.example", 443));
  assert.ok(open.permits("10.0.0.5", 8000));
  const acl = policy(
    {
      allow: [
        { host: "service.internal", ports: [443] },
        { host: "10.1.0.0/16", ports: [80] },
      ],
      deny: ["10.1.2.0/24"],
    },
    async () => [{ address: "10.1.2.3" }, { address: "10.1.3.4" }],
  );
  assert.ok(acl.permits("SERVICE.INTERNAL", 443));
  assert.ok(!acl.permits("service.internal", 80));
  assert.ok(!acl.permits("other.internal", 443));
  assert.ok(acl.permits("10.1.4.3", 80));
  assert.ok(!acl.permits("10.1.2.3", 80));
  assert.ok(!acl.permits("::ffff:10.1.2.3", 80));
  assert.deepEqual(await acl.addresses("service.internal"), [
    { address: "10.1.3.4" },
  ]);
  assert.throws(() => policy({ allow: [{ host: "*", ports: [0] }], deny: [] }));
});

test(
  "WISP forwards allowed TCP and refuses other ports and DNS",
  { timeout: 8000 },
  async (t) => {
    const echo = createServer((socket) => socket.pipe(socket));
    const listen = (server) =>
      new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    await listen(echo);
    t.after(() => echo.close());
    const port = echo.address().port;
    const origin = "https://opencode.mycompany.com";
    const gateway = createGateway(
      policy({ allow: [{ host: "localhost", ports: [port] }], deny: [] }),
      origin,
    );
    await listen(gateway);
    t.after(() => gateway.close());
    const host = "127.0.0.1:" + gateway.address().port;
    const url = "http://" + host + "/wisp/dns?type=A&name=";
    const dns = await fetch(url + "localhost", { headers: { origin } });
    assert.equal(dns.headers.get("access-control-allow-origin"), origin);
    assert.equal((await dns.json()).Answer[0].data, "127.0.0.1");
    assert.equal(
      (
        await fetch(url + "localhost", {
          headers: { origin: "https://other.invalid" },
        })
      ).status,
      403,
    );
    assert.equal(
      (await fetch(url + "denied.test", { headers: { origin } })).status,
      403,
    );
    const ws = new WebSocket("ws://" + host + "/wisp/", { origin });
    t.after(() => ws.terminate());
    const receive = async () => (await once(ws, "message"))[0];
    assert.equal((await receive())[0], 3);
    const connect = (id, port) =>
      ws.send(
        Buffer.concat([
          Buffer.from([1, id, 0, 0, 0, 1, port & 255, port >> 8]),
          Buffer.from("localhost"),
        ]),
      );
    connect(1, port === 443 ? 80 : 443);
    assert.deepEqual(await receive(), Buffer.from([4, 1, 0, 0, 0, 0x48]));
    connect(2, port);
    const data = Buffer.from([2, 2, 0, 0, 0, 42]);
    ws.send(data);
    assert.deepEqual(await receive(), data);
  },
);
