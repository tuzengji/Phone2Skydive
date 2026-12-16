// Which addresses share a network with this Mac, and what the Mac is called there.
// Used by the same-Wi-Fi mode: the host then listens on every interface and turns
// away anything that does not come from one of its own networks.
import os from "node:os";

// An address as 128 bits; IPv4 becomes its IPv4-mapped IPv6 form (::ffff:a.b.c.d).
export function bits(address: string): bigint | null {
  let text = address.split("%")[0]; // fe80::1%en0
  const v4 = text.match(/(?:^|:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if (Math.max(a, b, c, d) > 255) return null;
    const tail = `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
    text = text.includes(":") ? text.slice(0, text.length - v4[0].length + 1) + tail : `::ffff:${tail}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [], rest = halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - rest.length)).fill("0"), ...rest] : head;
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.reduce((sum, group) => (sum << 16n) | BigInt(parseInt(group, 16)), 0n);
}

export function inside(address: string, cidr: string) {
  const [network, length] = cidr.split("/");
  const a = bits(address), b = bits(network);
  const size = Number(length) + (network.includes(":") ? 0 : 96);
  if (a == null || b == null || !(size >= 0 && size <= 128)) return false;
  const shift = BigInt(128 - size);
  return a >> shift === b >> shift;
}

// Wi-Fi, Ethernet and Internet Sharing are en* and bridge*. A VPN or a proxy's tunnel
// (utun*) is not a network the phone is on.
const wired = (name: string) => /^(en|bridge)\d/.test(name);
const here = () => Object.entries(os.networkInterfaces()).filter(([name]) => wired(name)).flatMap(([, list]) => list ?? []).filter((net) => !net.internal);

let memo: { at: number; cidrs: string[] } | null = null;
export function subnets() {
  if (!memo || Date.now() - memo.at > 5000) memo = { at: Date.now(), cidrs: here().map((net) => net.cidr).filter((cidr): cidr is string => !!cidr) };
  return memo.cidrs;
}

// This Mac itself, anything on the same link (fe80::/10 is never routed), or an
// address inside one of the Mac's own subnets.
export function nearby(peer: string, cidrs = subnets()) {
  return ["127.0.0.0/8", "::1/128", "fe80::/10", ...cidrs].some((cidr) => inside(peer, cidr));
}

// The Mac's IPv4 addresses on those networks: what to type when its name does not resolve.
export const addresses = () => here().filter((net) => net.family === "IPv4").map((net) => net.address);

// "Someones-MacBook.local": the Mac announces this name on every network it joins, so
// it survives the router handing out a new address.
export function localName() {
  try {
    const name = new TextDecoder().decode(Bun.spawnSync(["scutil", "--get", "LocalHostName"]).stdout).trim();
    return /^[A-Za-z0-9-]+$/.test(name) ? `${name}.local` : null;
  } catch {
    return null;
  }
}
