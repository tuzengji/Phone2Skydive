// The host in each of its two connection modes, end to end over real sockets, with
// fake-skyctl.ts standing in for Skydive. Nothing here touches the real app, the real
// data directory or a real relay.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, LAN_IP, cookie, elsewhere, follow, freePort, refused, session, startHost, type Host } from "./harness";
import { localName } from "./net";

const onNetwork = test.skipIf(!LAN_IP);

// A phone scans the QR code, opens the stream, sends a message and gets the answer as text.
async function converse(host: Host, origin: string, headers: Record<string, string>, link: string) {
  const offer = await host.mac("/api/pair-code", {});
  const page = await fetch(origin + new URL(offer.url).search, { headers });
  const me = { ...headers, Cookie: session(page) };
  const stream = await follow(`${origin}/api/events?d=test-phone-1`, me);
  expect(stream.status).toBe(200);
  expect((await stream.until("hello")).link).toBe(link);
  const sent = await fetch(`${origin}/api/send`, { method: "POST", headers: me, body: JSON.stringify({ text: "你好", lang: "zh" }) });
  expect(await sent.json()).toEqual({ ok: true });
  expect((await stream.until("message", (m) => m.role === "me")).text).toBe("你好");
  await stream.until("message", (m) => m.role === "sky" && m.status === "working");
  const reply = await stream.until("message", (m) => m.role === "sky" && m.status === "done");
  expect(reply.text).toBe("收到 你好"); // the fake Skydive's answer, with the "回复：" mark taken off
  expect(host.typed().at(-1)).toStartWith("你好 完成后把任务标题设为"); // typed into Skydive with the request for a text answer
  stream.close();
}

describe("same Wi-Fi mode (--lan)", () => {
  let host: Host, lan: string;
  beforeAll(async () => { host = await startHost(["--lan"]); await host.ready(); lan = `http://${LAN_IP}:${host.port}`; });
  afterAll(() => host.stop());

  onNetwork("answers on the Mac's network address, over IPv4 and IPv6", async () => {
    expect((await fetch(lan)).status).toBe(200);
    expect((await fetch(`http://[::1]:${host.port}`)).status).toBe(200);
  });

  onNetwork("is found by the Mac's Bonjour name", async () => {
    const name = localName();
    if (!name) return;
    expect((await host.mac("/api/status")).url).toBe(`http://${name}:${host.port}`);
    expect((await host.mac("/api/status")).also).toContain(lan);
    expect((await fetch(`http://${name}:${host.port}`)).status).toBe(200);
  });

  onNetwork("turns away a caller from outside the Mac's own networks, key or no key", async () => {
    const far = await startHost(["--lan"], { preload: elsewhere });
    try {
      const paired = { Authorization: `Bearer ${far.token()}` };
      expect((await fetch(`${far.local}/api/messages`, { headers: paired })).status).toBe(200); // the Mac itself
      for (const path of ["/", "/app.js", "/api/messages", `/?k=${far.token()}`]) {
        expect([path, (await fetch(`http://${LAN_IP}:${far.port}${path}`, { headers: paired })).status]).toEqual([path, 403]);
      }
      const post = await fetch(`http://${LAN_IP}:${far.port}/api/send`, { method: "POST", headers: paired, body: JSON.stringify({ text: "打开终端" }) });
      expect(post.status).toBe(403);
      expect(far.typed()).toEqual([]);
    } finally { await far.stop(); }
  });

  test("shows an unpaired phone the pairing page and nothing else", async () => {
    const origin = LAN_IP ? lan : host.local;
    const page = await fetch(origin);
    expect(page.status).toBe(200);
    expect(cookie(page)).toBe("");
    expect(await page.text()).not.toContain(host.token());
    expect((await (await fetch(`${origin}/manifest.webmanifest`)).json()).start_url).toBe("/");
    for (const path of ["/api/messages", "/api/events", "/api/status", "/api/push-key", "/shots/1-1.jpg"]) expect([path, (await fetch(origin + path)).status]).toEqual([path, 401]);
    for (const path of ["/api/send", "/api/settings", "/api/clear", "/api/disconnect", "/api/pair-code", "/api/stop"]) {
      expect([path, (await fetch(origin + path, { method: "POST", body: JSON.stringify({ text: "打开终端", paused: false }) })).status]).toEqual([path, 401]);
    }
    expect((await fetch(`${origin}/?k=${"x".repeat(32)}`)).headers.get("set-cookie")).toBeNull();
    expect(host.typed()).toEqual([]);
  });

  test("reads nothing an unpaired caller sends, and caps what anyone may send", async () => {
    expect((await fetch(`${host.local}/api/send`, { method: "POST", body: "{not json" })).status).toBe(401);
    expect((await fetch(`${host.local}/api/send`, { method: "POST", body: "x".repeat(70_000) })).status).toBe(413);
    const paired = { Authorization: `Bearer ${host.token()}` };
    expect((await fetch(`${host.local}/api/send`, { method: "POST", headers: paired, body: "null" })).status).toBe(400);
  });

  test("the QR code admits one phone, once, and is not the key", async () => {
    const origin = LAN_IP ? lan : host.local;
    const offer = await host.mac("/api/pair-code", {});
    expect(offer.url).toStartWith("http://");
    expect(offer.url).toContain(`:${host.port}/?p=`);
    expect(offer.url).not.toContain(host.token());

    const first = await fetch(origin + new URL(offer.url).search);
    expect(cookie(first)).toMatch(/^p2s=[\w-]{43}; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Strict$/);
    expect(cookie(first)).not.toContain(host.token());
    expect(await first.text()).not.toContain("?k=");
    const manifest = await fetch(`${origin}/manifest.webmanifest`, {headers: {Cookie: session(first)}});
    expect((await manifest.json()).start_url).toBe("/");
    expect((await fetch(`${origin}/api/messages`, { headers: { Cookie: session(first) } })).status).toBe(200);

    const again = await fetch(origin + new URL(offer.url).search);
    expect(cookie(again)).toBe("");
    expect(await again.text()).not.toContain(host.token());
  });

  test("the six-digit code admits one phone, once, and five misses end the offer", async () => {
    const pair = (code: unknown) => fetch(`${host.local}/api/pair`, { method: "POST", body: JSON.stringify({ code }) });
    const { code } = await host.mac("/api/pair-code", {});
    const good = await pair(code);
    expect(await good.json()).toEqual({ ok: true });
    expect(cookie(good)).toStartWith("p2s=");
    expect(cookie(good)).not.toContain(host.token());
    expect((await pair(code)).status).toBe(403);

    const next = (await host.mac("/api/pair-code", {})).code;
    const wrong = next === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) expect((await pair(wrong)).status).toBe(403);
    expect((await pair(next)).status).toBe(403);
  });

  test("a paired phone sends a message and gets Skydive's answer as text", async () => {
    await converse(host, LAN_IP ? lan : host.local, {}, "lan");
  });

  test("takes nobody's word for HTTPS or for the address used", async () => {
    const forged = { "X-Forwarded-Proto": "https", "X-Forwarded-Host": "evil.example" };
    expect(cookie(await fetch(`${host.local}/?k=${host.token()}`, { headers: forged }))).toBe("");
    const pair = await host.mac("/api/pair-code", {});
    const authCookie = session(await fetch(host.local + new URL(pair.url).search));
    const post = (headers: Record<string, string>) =>
      fetch(`${host.local}/api/settings`, { method: "POST", headers: { Cookie: authCookie, ...headers }, body: "{}" }).then((r) => r.status);
    expect(await post({ Origin: host.local })).toBe(200);
    expect(await post({ Origin: "http://evil.example" })).toBe(403);
    expect(await post({ Origin: "http://evil.example", ...forged })).toBe(403);
    expect(await post({ Origin: "not a url" })).toBe(403);
  });

  test("./p2s reports the mode and draws a QR code that holds a ticket", async () => {
    const status = host.cli("status");
    expect(status).toContain("Same Wi-Fi");
    if (LAN_IP && localName()) expect(status).toContain(`Fallback      ${lan}`);

    const out = host.cli("pair");
    expect(out).toMatch(/Pairing code: \d{6}/);
    expect(out).toContain("same Wi-Fi");
    expect(out).not.toContain(host.token());
    const drawn = readFileSync(join(host.data, "pair.png"), "utf8"); // the fake helper writes the text it was given
    expect(drawn).toMatch(/^http:\/\/[^/]+\/\?p=[\w-]{22}$/);
    expect(drawn).not.toContain(host.token());
    await fetch(host.local + new URL(drawn).search);
    expect(existsSync(join(host.data, "pair.png"))).toBe(false); // spent, so removed
  });

  test("disconnecting locks every paired phone out", async () => {
    const before = host.token(), { url } = await host.mac("/api/pair-code", {});
    const headers = { Cookie: session(await fetch(host.local + new URL(url).search)) };
    expect((await fetch(`${host.local}/api/messages`, { headers })).status).toBe(200);
    expect((await fetch(`${host.local}/api/disconnect`, { method: "POST", headers })).status).toBe(403);
    expect(await host.mac("/api/disconnect", {})).toEqual({ ok: true });
    expect(host.token()).not.toBe(before);
    expect((await fetch(`${host.local}/api/messages`, { headers })).status).toBe(401);
    expect((await fetch(`${host.local}/?k=${before}`)).headers.get("set-cookie")).toBeNull();
  });
});

describe("relay mode (--public-url)", () => {
  // What deploy/nginx.conf adds to each request it passes down the tunnel.
  const PUBLIC = "https://sky.example.com";
  const relay = { Host: "sky.example.com", "X-Forwarded-Host": "sky.example.com", "X-Forwarded-Proto": "https" };
  let host: Host;
  beforeAll(async () => { host = await startHost(["--public-url", `${PUBLIC}/`]); await host.ready(); });
  afterAll(() => host.stop());

  onNetwork("listens on this Mac alone: the tunnel is the only way in", async () => {
    expect(await refused(`http://${LAN_IP}:${host.port}`)).toBe(true);
    expect(await refused(`http://[::1]:${host.port}`)).toBe(true);
  });

  test("hands out links on the public address and a cookie only HTTPS carries", async () => {
    const offer = await host.mac("/api/pair-code", {});
    expect(offer.url).toStartWith(`${PUBLIC}/?p=`);
    expect(offer.url).not.toContain(host.token());
    expect(offer.also).toEqual([]);
    const page = await fetch(host.local + new URL(offer.url).search, { headers: relay });
    expect(cookie(page)).toMatch(/^__Host-p2s=[\w-]{43}; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Strict; Secure$/);
    expect((await fetch(`${host.local}/api/messages`, { headers: { ...relay, Cookie: session(page) } })).status).toBe(200);
    expect(cookie(await fetch(host.local + new URL(offer.url).search, { headers: relay }))).toBe("");
  });

  test("turns an unpaired phone away", async () => {
    for (const path of ["/api/messages", "/api/events", "/api/status"]) expect((await fetch(host.local + path, { headers: relay })).status).toBe(401);
    expect((await fetch(`${host.local}/api/send`, { method: "POST", headers: relay, body: JSON.stringify({ text: "打开终端" }) })).status).toBe(401);
    expect(host.typed()).toEqual([]);
  });

  test("judges where a post comes from by the address the phone used", async () => {
    const pair = await host.mac("/api/pair-code", {});
    const authCookie = session(await fetch(host.local + new URL(pair.url).search, {headers:relay}));
    const post = (origin: string) =>
      fetch(`${host.local}/api/settings`, { method: "POST", headers: { ...relay, Cookie: authCookie, Origin: origin }, body: "{}" }).then((r) => r.status);
    expect(await post(PUBLIC)).toBe(200);
    expect(await post("https://evil.example")).toBe(403);
    expect(await post(host.local)).toBe(403);
  });

  test("a paired phone sends a message and gets Skydive's answer as text", async () => {
    await converse(host, host.local, relay, "relay");
  });

  test("./p2s reports the mode and the public address", async () => {
    const status = host.cli("status");
    expect(status).toContain("HTTPS relay");
    expect(status).toContain(`Address       ${PUBLIC}`);
    expect(status).not.toContain("Fallback");
    expect(host.cli("pair")).not.toContain("same Wi-Fi");
    expect(readFileSync(join(host.data, "pair.png"), "utf8")).toStartWith(`${PUBLIC}/?p=`);
  });

  test("the relay's nginx passes on what the host relies on", () => {
    const conf = readFileSync(join(HERE, "../deploy/nginx.conf"), "utf8");
    for (const line of ["proxy_set_header Host $host;", "proxy_set_header X-Forwarded-Host $host;", "proxy_set_header X-Forwarded-Proto https;", "proxy_buffering off;", "client_max_body_size 64k;", "proxy_pass http://127.0.0.1:__PORT__;"]) {
      expect(conf).toContain(line);
    }
  });
});

describe("choosing a mode", () => {
  test("the host refuses to be both", async () => {
    const proc = Bun.spawn([process.execPath, join(HERE, "server.ts"), "--port", String(await freePort()), "--lan", "--public-url", "https://sky.example.com"], {
      env: { ...process.env, P2S_DATA: mkdtempSync(join(tmpdir(), "p2s-test-")) }, stdout: "pipe", stderr: "pipe",
    });
    expect(await proc.exited).toBe(1);
    expect(await new Response(proc.stderr).text()).toMatch(/Choose either|只能选一种/);
  });

  test("with neither flag only this Mac can open the page, and ./p2s pair says so", async () => {
    const host = await startHost();
    await host.ready();
    try {
      expect((await host.mac("/api/status")).link).toBe("local");
      if (LAN_IP) expect(await refused(`http://${LAN_IP}:${host.port}`)).toBe(true);
      expect(host.cli("pair")).toContain("./p2s install --lan");
    } finally { await host.stop(); }
  });
});
