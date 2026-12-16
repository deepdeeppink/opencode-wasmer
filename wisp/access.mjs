import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

function matcher(value) {
  if (value === "*") return () => true;
  if (typeof value !== "string" || !value) throw Error("Invalid WISP host");
  if (value.includes("/")) {
    const [network, bits] = ipaddr.parseCIDR(value);
    return (host) => {
      if (!isIP(host)) return false;
      const ip = ipaddr.process(host);
      return ip.kind() === network.kind() && ip.match(network, bits);
    };
  }
  if (isIP(value)) {
    const address = ipaddr.process(value).toString();
    return (host) =>
      !!isIP(host) && ipaddr.process(host).toString() === address;
  }
  if (!/^[a-z0-9._-]+$/i.test(value))
    throw Error("Use a hostname, IP, CIDR or *");
  return (host) => host.toLowerCase() === value.toLowerCase();
}

export function policy(config, resolve = lookup) {
  const deny = config.deny.map(matcher);
  const allow = config.allow.map(({ host, ports }) => {
    if (
      ports !== "*" &&
      (!Array.isArray(ports) ||
        !ports.length ||
        !ports.every((p) => Number.isInteger(p) && p > 0 && p <= 65535))
    )
      throw Error("Invalid WISP ports");
    return { matches: matcher(host), ports };
  });
  const blocked = (host) => deny.some((matches) => matches(host));
  function permits(host, port) {
    return (
      !!host &&
      !blocked(host) &&
      allow.some(
        ({ matches, ports }) =>
          matches(host) &&
          (port === undefined || ports === "*" || ports.includes(port)),
      )
    );
  }
  async function addresses(host) {
    if (!permits(host)) return [];
    const records = await resolve(host, { all: true, order: "ipv4first" });
    return records.filter((r) => !blocked(r.address));
  }
  return { permits, addresses };
}
