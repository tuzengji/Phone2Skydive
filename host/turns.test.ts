// What becomes of a reply in progress when the host, the helper or Skydive itself goes
// away mid-task. fake-skyctl.ts plays Skydive; P2S_FAKE_WORK is how long its tasks take.
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { follow, startHost, type Host } from "./harness";

const watch = (host: Host) => follow(`${host.local}/api/events?d=test-phone-1`, host.paired());
const send = (host: Host, text: string) => fetch(`${host.local}/api/send`, { method: "POST", headers: host.paired(), body: JSON.stringify({ text, lang: "zh" }) }).then((r) => r.json());
const working = (m: any) => m.role === "sky" && m.status === "working";

test("a host restarted mid-task takes the reply up again", async () => {
  const slow = { P2S_FAKE_WORK: "1500" };
  const first = await startHost([], { env: slow });
  await first.ready();
  let stream = await watch(first);
  expect(await send(first, "整理桌面")).toEqual({ ok: true });
  const open = await stream.until("message", working);
  stream.close();
  await first.stop({ keep: true }); // as ./p2s restart does

  const second = await startHost([], { env: slow, from: first });
  try {
    stream = await watch(second);
    const hello = await stream.until("hello");
    expect(hello.messages.find((m: any) => m.id === open.id).status).toBe("working"); // still open, not abandoned
    const reply = await stream.until("message", (m) => m.id === open.id && m.status !== "working");
    expect([reply.status, reply.text]).toEqual(["done", "收到 整理桌面"]);
    expect(second.typed()).toHaveLength(1); // typed into Skydive once, not again
    stream.close();
  } finally { await second.stop(); }
});

test("a reply that was already abandoned stays closed after a restart", async () => {
  const first = await startHost();
  await first.ready();
  const stream = await watch(first);
  await send(first, "你好");
  const reply = await stream.until("message", (m) => m.role === "sky" && m.status === "done");
  stream.close();
  await first.stop({ keep: true });
  const second = await startHost([], { from: first });
  try {
    expect((await second.mac("/api/status")).working).toBe(false);
    const again = await watch(second);
    expect((await again.until("hello")).messages.find((m: any) => m.id === reply.id).status).toBe("done");
    again.close();
  } finally { await second.stop(); }
});

test("the helper dying mid-task does not lose the reply", async () => {
  const host = await startHost([], { env: { P2S_FAKE_WORK: "1500" } });
  try {
    await host.ready();
    const stream = await watch(host);
    await send(host, "整理桌面");
    await stream.until("message", working);
    Bun.spawnSync(["pkill", "-P", String(host.pid), "-f", "fake-skyctl.ts watch"]);
    await stream.until("sky", (sky) => !sky.online);
    // The host starts the helper again three seconds later, and the answer is in the title by then.
    const reply = await stream.until("message", (m) => m.role === "sky" && m.status !== "working", 9000);
    expect([reply.status, reply.text]).toEqual(["done", "收到 整理桌面"]);
    stream.close();
  } finally { await host.stop(); }
}, 15_000);

test("when Skydive quits after answering, the answer still arrives", async () => {
  const host = await startHost([], { env: { P2S_FAKE_WORK: "300", P2S_GRACE: "1200" } });
  try {
    await host.ready();
    const stream = await watch(host);
    await send(host, "整理桌面");
    await stream.until("message", working);
    writeFileSync(join(host.data, "quit"), ""); // Skydive is gone before the host has read the title
    const reply = await stream.until("message", (m) => m.role === "sky" && m.status !== "working");
    expect([reply.status, reply.text]).toEqual(["done", "收到 整理桌面"]);
    stream.close();
  } finally { await host.stop(); }
});

test("when Skydive quits mid-task, the phone is told the outcome is unknown, not to send again", async () => {
  const host = await startHost([], { env: { P2S_FAKE_WORK: "60000", P2S_GRACE: "600" } });
  try {
    await host.ready();
    const stream = await watch(host);
    await send(host, "整理桌面");
    await stream.until("message", working);
    writeFileSync(join(host.data, "quit"), "");
    const reply = await stream.until("message", (m) => m.role === "sky" && m.status !== "working");
    expect(reply.status).toBe("failed");
    expect(reply.text).toContain("不确定这条有没有执行完");
    expect((await host.mac("/api/status")).working).toBe(false);
    stream.close();
  } finally { await host.stop(); }
});

test("a task Skydive never visibly starts on is settled, not left spinning", async () => {
  // The whole task ran while the message was still being typed: the helper has nothing new to report.
  const host = await startHost([], { env: { P2S_FAKE_WORK: "0" } });
  try {
    await host.ready();
    const stream = await watch(host);
    await send(host, "你好");
    const reply = await stream.until("message", (m) => m.role === "sky" && m.status !== "working", 13_000);
    expect([reply.status, reply.text]).toEqual(["done", "收到 你好"]);
    stream.close();
  } finally { await host.stop(); }
}, 20_000);
