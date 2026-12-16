import { expect, test } from "bun:test";
import { addresses, inside, nearby, subnets } from "./net";

test("tells which addresses fall inside a subnet", () => {
  expect(inside("192.168.1.23", "192.168.1.5/24")).toBe(true);
  expect(inside("192.168.2.23", "192.168.1.5/24")).toBe(false);
  expect(inside("::ffff:192.168.1.23", "192.168.1.5/24")).toBe(true); // IPv4 arriving on an IPv6 socket
  expect(inside("172.20.10.2", "172.20.10.1/28")).toBe(true);
  expect(inside("172.20.10.17", "172.20.10.1/28")).toBe(false);
  expect(inside("fd00:1:2:3::9", "fd00:1:2:3:aaaa::1/64")).toBe(true);
  expect(inside("fd00:1:2:4::9", "fd00:1:2:3:aaaa::1/64")).toBe(false);
  expect(inside("192.168.1.23", "fd00::1/64")).toBe(false);
  for (const junk of ["", "localhost", "999.1.1.1", "1.2.3", "::1::2", "g::1"]) expect(inside(junk, "0.0.0.0/0")).toBe(false);
});

test("lets in this Mac and its own networks, nothing else", () => {
  const home = ["192.168.1.5/24", "fe80::1c2d:3e4f:5a6b:7c8d/64", "2408:8207:1234:5678::5/64"];
  for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "192.168.1.77", "::ffff:192.168.1.77", "fe80::aa:bb%en0", "2408:8207:1234:5678:9:9:9:9"]) {
    expect([peer, nearby(peer, home)]).toEqual([peer, true]);
  }
  // Another private network, the internet, a VPN peer, and no address at all.
  for (const peer of ["192.168.2.77", "10.0.0.8", "8.8.8.8", "::ffff:8.8.8.8", "2408:8207:1234:9999::1", "100.101.102.103", ""]) {
    expect([peer, nearby(peer, home)]).toEqual([peer, false]);
  }
});

test("counts each of the Mac's own addresses as nearby", () => {
  for (const address of addresses()) expect(nearby(address, subnets())).toBe(true);
});
