import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { server, packet, logging } from "@mercuryworkshop/wisp-js/server";
import { policy } from "./access.mjs";

export function createGateway(access, appOrigin) {
  if (
    !appOrigin ||
    !/^https?:/.test(appOrigin) ||
    new URL(appOrigin).origin !== appOrigin
  )
    throw Error(
      "APP_ORIGIN must be an HTTP(S) origin without a trailing slash",
    );
  // wisp-js resolves the destination before connecting. Apply the same
  // address exclusions here and on the SDK's DNS-JSON endpoint.
  Object.assign(server.options, {
    allow_udp_streams: false,
    allow_private_ips: true,
    allow_loopback_ips: true,
    stream_limit_total: 128,
    dns_method: async (host) => {
      const [record] = await access.addresses(host);
      if (!record) throw Error("No permitted address");
      return record.address;
    },
  });
  logging.set_level(logging.ERROR);
  class Connection extends server.ServerConnection {
    create_stream(id, type, host, port) {
      if (type !== packet.stream_types.TCP || !access.permits(host, port)) {
        this.ws.send(
          new packet.WispPacket({
            type: packet.ClosePayload.type,
            stream_id: id,
            payload: new packet.ClosePayload({
              reason: packet.close_reasons.HostBlocked,
            }),
          }),
        );
        return;
      }
      super.create_stream(id, type, host, port);
    }
  }

  const http = createServer(async (req, res) => {
    if (req.url === "/healthz") return res.end("ok");
    if (req.method !== "GET" || !req.url.startsWith("/wisp/dns?"))
      return res.writeHead(404).end();
    if (req.headers.origin !== appOrigin) return res.writeHead(403).end();
    res.setHeader("Access-Control-Allow-Origin", appOrigin);
    res.setHeader("Vary", "Origin");
    const params = new URLSearchParams(req.url.split("?")[1]);
    const host = params.get("name");
    const type = params.get("type");
    if (!host || !["A", "AAAA"].includes(type)) return res.writeHead(400).end();
    if (!access.permits(host)) return res.writeHead(403).end();
    res.setHeader("Content-Type", "application/dns-json");
    res.setHeader("Cache-Control", "no-store");
    try {
      const family = type === "A" ? 4 : 6;
      const records = await access.addresses(host);
      const Answer = records
        .filter((r) => r.family === family)
        .map((r) => ({
          name: host,
          type: family === 4 ? 1 : 28,
          TTL: 30,
          data: r.address,
        }));
      res.end(JSON.stringify({ Status: 0, Answer }));
    } catch {
      res.end(JSON.stringify({ Status: 3 }));
    }
  });
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024 * 1024,
  });
  http.on("upgrade", (req, socket, head) => {
    if (req.url !== "/wisp/" || req.headers.origin !== appOrigin)
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, async (ws) => {
      ws.binaryType = "arraybuffer";
      ws.on("error", () => ws.terminate());
      const conn = new Connection(ws, req.url, {
        wisp_version: ws.protocol === "wisp-v2" ? 2 : 1,
      });
      try {
        await conn.setup();
        await conn.run();
      } catch {
        ws.terminate();
        await conn.cleanup();
      }
    });
  });
  return http;
}

if (import.meta.main) {
  const config = JSON.parse(readFileSync("/etc/wisp/access.json", "utf8"));
  createGateway(policy(config), process.env.APP_ORIGIN).listen(4000, "0.0.0.0");
}
