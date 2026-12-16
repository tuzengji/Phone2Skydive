import { expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { startHost, session, type Host } from "./harness";
import { devices, lifetime } from "./devices";

async function pair(host: Host) {
  const { code } = await host.mac("/api/pair-code", {});
  const res = await fetch(host.local + "/api/pair", { method: "POST", body: JSON.stringify({ code }) });
  return { Cookie: session(res) };
}

test("devices are independent, revocable and never stored in plaintext", async () => {
  const host = await startHost();
  try {
    const one = await pair(host), two = await pair(host);
    expect(one).not.toEqual(two);
    const all = (await host.mac("/api/devices")).devices;
    expect(all).toHaveLength(2);
    expect(all[0].digest).toBeUndefined();
    expect(readFileSync(join(host.data, "devices.json"), "utf8")).not.toContain(one.Cookie.split("=")[1]);
    const status = async (headers: any, path = "status") => (await fetch(host.local + "/api/" + path, { headers })).status;
    expect(await status(one)).toBe(200);
    expect(await status(one,"devices")).toBe(403);
    expect(await status({ ...host.paired(), "X-Forwarded-Proto": "https" })).toBe(401);
    expect(await status({ Cookie: "p2s=" + host.token() })).toBe(401);
    expect(await host.mac("/api/revoke", { id: all[0].id })).toEqual({ok:true});
    expect(await status(one)).toBe(401);
    expect(await status(two)).toBe(200);
    await fetch(host.local + "/api/logout", { method:"POST", headers:two });
    expect(await status(two)).toBe(401);
  } finally { await host.stop(); }
});

test("sessions survive a restart, expire and follow a Mac key rotation", () => {
  const dir = mkdtempSync(join(tmpdir(), "p2s-session-"));
  try {
    const file = join(dir, "devices.json");
    const secret = devices(file, "A", () => 1).issue("test");
    expect(devices(file, "A", () => 2).lookup(secret)).toBeTruthy();
    expect(devices(file, "B", () => 3).lookup(secret)).toBeUndefined();
    expect(devices(file, "A", () => lifetime*1000+10).lookup(secret)).toBeUndefined();
  } finally { rmSync(dir, {recursive:true,force:true}); }
});

test("concurrent sends and a retry after restart type once", async () => {
  const body = { text: "Test", id: "ab".repeat(16) };
  let host = await startHost();
  try {
    await host.ready();
    await Promise.all([host.mac("/api/send", body),host.mac("/api/send", body)]);
    expect(host.typed()).toHaveLength(1);
    expect(host.typed()[0]).toContain("Reply:");
    await host.stop({keep:true});
    host = await startHost([], {from:host});
    await host.ready();
    expect(await host.mac("/api/send", body)).toEqual({ok:true});
    expect(host.typed()).toHaveLength(1);
  } finally {await host.stop();}
});

test("no task title cannot report success, and overlong requests never reach the helper", async () => {
  const host = await startHost([], {env:{P2S_FAKE_TITLE:""}});
  try {
    await host.ready();
    expect((await host.mac("/api/send", {text:"x".repeat(1501)})).error).toBe("bad_text");
    expect(host.typed()).toEqual([]);
    await host.mac("/api/send", {text:"Example"});
    for(let i=0;i<80 && (await host.mac("/api/status")).working;i++) await Bun.sleep(50);
    const last=(await host.mac("/api/messages")).messages.at(-1);
    expect(last.status).toBe("failed");
    expect(last.text).toContain("Check the Mac");
  } finally { await host.stop(); }
}, 8000);

test("tunnel fails on a port conflict without stopping other services", () => {
  const box=mkdtempSync(join(tmpdir(), "p2s-tunnel-"));
  try {
    writeFileSync(join(box, "ssh"), '#!/bin/sh\necho "$@" >> "$CALLS"\nexit 255\n',{ mode:0o755 });
    const calls=join(box,"calls");
    const result=Bun.spawnSync(["/bin/zsh",join(import.meta.dir,"../scripts/tunnel.sh"),"example"], { env:{PATH:box+":/usr/bin:/bin",CALLS:calls}});
    expect(result.exitCode).toBe(255);
    const args=readFileSync(calls,"utf8").trim().split("\n");
    expect(args).toHaveLength(1);
    expect(args[0]).toContain("ExitOnForwardFailure=yes");
    expect(args[0]).not.toContain("kill");
  } finally {rmSync(box,{recursive:true,force:true});}
});
