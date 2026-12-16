// What the end-to-end tests share: a host started on a free port with its own data
// directory and fake-skyctl.ts in place of Skydive, and a reader for its event stream.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addresses } from "./net";

export const HERE = import.meta.dir;
// A proxy set in the shell would answer for addresses a test expects to be closed.
for (const name of Object.keys(process.env)) if (/^(https?|all|no)_proxy$/i.test(name)) delete process.env[name];

export const LAN_IP = addresses()[0]; // undefined on a machine with no network

export async function freePort() {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  await probe.stop(true);
  return port!;
}

// `./p2s status` asks launchd about the installed service; in a test it gets this instead.
const shims = mkdtempSync(join(tmpdir(), "p2s-shims-"));
writeFileSync(join(shims, "launchctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
// A host started with `elsewhere` believes the Mac's only network is 10.99.0.0/24.
export const elsewhere = join(shims, "elsewhere.ts");
writeFileSync(elsewhere, `import os from "node:os";
os.networkInterfaces = () => ({ en0: [{ address: "10.99.0.5", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "10.99.0.5/24" }] });`);
process.on("exit", () => rmSync(shims, { recursive: true, force: true })); // shared by every test file, so not afterAll

type Options = { preload?: string; env?: Record<string, string>; from?: { data: string; port: number } };
export async function startHost(flags: string[] = [], { preload, env: extra = {}, from }: Options = {}) {
  const data = from?.data ?? mkdtempSync(join(tmpdir(), "p2s-test-")), port = from?.port ?? (await freePort());
  const env = { ...process.env, P2S_DATA: data, P2S_FAKE: data, P2S_PORT: String(port), P2S_SKYCTL: join(HERE, "fake-skyctl.ts"), ...extra };
  const proc = Bun.spawn([process.execPath, ...(preload ? ["--preload", preload] : []), join(HERE, "server.ts"), "--port", String(port), ...flags], { env, stdout: "pipe", stderr: "pipe" });
  const local = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && !(await fetch(local).then(() => true, () => false)); i++) await Bun.sleep(50);
  const token = () => readFileSync(join(data, "token"), "utf8").trim();
  const mac = (path: string, body?: unknown) => // what ./p2s does on the Mac
    fetch(local + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token()}` }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json() as any);
  return {
    data, port, local, token, mac, pid: proc.pid,
    paired: () => ({ Authorization: `Bearer ${token()}` }),
    async ready() { for (let i = 0; i < 100 && !(await mac("/api/status")).sky.online; i++) await Bun.sleep(50); }, // the helper's first report
    cli(...args: string[]) {
      const run = Bun.spawnSync([process.execPath, join(HERE, "cli.ts"), ...args], { env: { ...env, P2S_LANG: "en", PATH: `${shims}:${process.env.PATH}` } });
      return run.stdout.toString() + run.stderr.toString();
    },
    typed: () => (existsSync(join(data, "typed.log")) ? readFileSync(join(data, "typed.log"), "utf8").trim().split("\n") : []),
    // `keep` leaves the data directory behind, as a host that is about to be started again would.
    async stop({ keep = false } = {}) { proc.kill(); await proc.exited; if (!keep) rmSync(data, { recursive: true, force: true }); },
  };
}
export type Host = Awaited<ReturnType<typeof startHost>>;

export const refused = (url: string) => fetch(url).then(() => false, (error) => error.code === "ECONNREFUSED");
export const cookie = (response: Response) => response.headers.get("set-cookie") ?? "";
export const session = (response: Response) => cookie(response).split(";")[0]; // "name=value", to send back

// Follows the host's event stream the way the page does.
export async function follow(url: string, headers: Record<string, string>) {
  const abort = new AbortController();
  const response = await fetch(url, { headers, signal: abort.signal });
  const seen: { event: string; data: any }[] = [];
  (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body!) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let cut; (cut = buffer.indexOf("\n\n")) >= 0; buffer = buffer.slice(cut + 2)) {
        const frame = buffer.slice(0, cut);
        seen.push({ event: frame.match(/^event: (.*)$/m)![1], data: JSON.parse(frame.match(/^data: (.*)$/m)![1]) });
      }
    }
  })().catch(() => {});
  return {
    status: response.status,
    async until(event: string, match: (data: any) => boolean = () => true, ms = 5000) {
      for (const deadline = Date.now() + ms; Date.now() < deadline; await Bun.sleep(20)) {
        const hit = seen.find((item) => item.event === event && match(item.data));
        if (hit) return hit.data;
      }
      throw new Error(`no "${event}" event in ${ms} ms; saw ${seen.map((item) => item.event).join(", ")}`);
    },
    close: () => abort.abort(),
  };
}
