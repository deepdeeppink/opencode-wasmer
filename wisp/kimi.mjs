import { readFileSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { createGateway } from "./server.mjs";
import { policy } from "./access.mjs";

const test = process.env.OC_TEST_BUILD === "1";
const origin = test ? "http://127.0.0.1:5175" : "http://127.0.0.1:5174";
const port = test ? 4002 : 4001;
const config = new URL(
  test
    ? "../dist-profile/sdk/network.json"
    : "../dist-offline/sdk/network.json",
  import.meta.url,
);
const settings = JSON.parse(readFileSync(config, "utf8"));
const wispOrigin = "http://127.0.0.1:" + port;
if (settings.wispOrigin && settings.wispOrigin !== wispOrigin)
  throw Error("A different WISP origin is configured");
const host = "api.kimi.ai";
// Wasmer connects to the IP returned by DNS. Pin both to the same snapshot.
const records = await lookup(host, { all: true, order: "ipv4first" });
const access = policy(
  {
    allow: [host, ...records.map((r) => r.address)].map((host) => ({
      host,
      ports: [443],
    })),
    deny: [
      "127.0.0.0/8",
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "169.254.0.0/16",
      "::1",
      "fc00::/7",
      "fe80::/10",
    ],
  },
  async (name) =>
    name === host ? records : records.filter((r) => r.address === name),
);
createGateway(access, origin).listen(port, "127.0.0.1", () => {
  writeFileSync(config, JSON.stringify({ ...settings, wispOrigin }));
  console.log("Kimi WISP ready. Reload " + origin);
});
