// `./p2s install` for each mode, run against a copy of the scripts in a scratch
// directory with launchctl, swiftc and codesign replaced by stand-ins. The real
// service, its app and its permissions are never touched.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..");
const box = realpathSync(mkdtempSync(join(tmpdir(), "p2s-install-"))); // /var is a link to /private/var
afterAll(() => rmSync(box, { recursive: true, force: true }));

const root = join(box, "repo"), home = join(box, "home"), shims = join(box, "shims"), calls = join(box, "launchctl.log");
for (const dir of ["scripts", "host", "mac/launcher"]) mkdirSync(join(root, dir), { recursive: true });
mkdirSync(home);
mkdirSync(shims);
for (const file of ["scripts/agent.sh", "scripts/tunnel.sh", "host/cli.ts", "run.sh"]) cpSync(join(REPO, file), join(root, file));
writeFileSync(join(root, "mac/launcher/main.swift"), "");
const shim = (name: string, body: string) => { writeFileSync(join(shims, name), `#!/bin/sh\n${body}\n`); chmodSync(join(shims, name), 0o755); };
shim("launchctl", `echo "$@" >> "${calls}"\n[ "$1" = print ] && exit 1\nexit \${FAIL_BOOTSTRAP:-0}`);
shim("swiftc", "exit 0");
shim("codesign", "exit 0");
shim("nc", "exit 0"); // "the port answers"
shim("bun", `exec "${process.execPath}" "$@"`);
const PATH = `${shims}:/usr/bin:/bin`;

function p2s(args: string[], env: Record<string, string> = {}) {
  // Whatever happens below, launchctl must be the stand-in.
  expect(Bun.which("launchctl", { PATH })).toBe(join(shims, "launchctl"));
  const run = Bun.spawnSync([process.execPath, join(root, "host/cli.ts"), ...args], { env: { PATH, HOME: home, P2S_DATA: join(box, "data"), P2S_PORT: "1", ...env } });
  return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
}
const job = (label: string) => readFileSync(join(home, "Library/LaunchAgents", `${label}.plist`), "utf8");
const args = (plist: string) => [...plist.match(/<array>(.*)<\/array>/)![1].matchAll(/<string>(.*?)<\/string>/g)].map((m) => m[1]);
const loaded = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");

test("install wants exactly one mode", () => {
  for (const bad of [[], ["--lan", "--public-url", "https://sky.example.com"], ["--public-url"], ["--public-url", "http://sky.example.com"], ["--public-url", "sky.example.com"]]) {
    const { code, out } = p2s(["install", ...bad]);
    expect([bad, code]).toEqual([bad, 1]);
    expect(out).toContain("./p2s install --lan");
    expect(out).toContain("./p2s install --public-url https://");
  }
  expect(loaded()).toBe("");
  expect(existsSync(join(home, "Library/LaunchAgents"))).toBe(false);
});

test("install --lan starts the host in same Wi-Fi mode, and needs no tunnel", () => {
  const { code, out } = p2s(["install", "--lan"]);
  expect(code).toBe(0);
  expect(out).toContain("running. next: ./p2s pair");
  expect(args(job("com.phone2skydive.host"))).toEqual([join(root, "bin/Phone2Skydive.app/Contents/MacOS/Phone2Skydive"), join(root, "run.sh"), "--awake", "--lan"]);
  expect(existsSync(join(home, "Library/LaunchAgents/com.phone2skydive.tunnel.plist"))).toBe(false);
  expect(loaded()).toContain(`bootstrap gui/${process.getuid!()} ${join(home, "Library/LaunchAgents/com.phone2skydive.host.plist")}`);
});

test("install --public-url starts the host in relay mode, and tunnel holds the way in", () => {
  expect(p2s(["install", "--public-url", "https://sky.example.com"]).code).toBe(0);
  expect(args(job("com.phone2skydive.host")).slice(2)).toEqual(["--awake", "--public-url", "https://sky.example.com"]);
  expect(p2s(["tunnel", "my-server"]).code).toBe(0);
  expect(args(job("com.phone2skydive.tunnel"))).toEqual([join(root, "scripts/tunnel.sh"), "my-server", "18765"]);
});

test("going back to same Wi-Fi mode takes the tunnel down", () => {
  const { code, out } = p2s(["install", "--lan"]);
  expect(code).toBe(0);
  expect(out).toContain("removed com.phone2skydive.tunnel");
  expect(existsSync(join(home, "Library/LaunchAgents/com.phone2skydive.tunnel.plist"))).toBe(false);
  expect(loaded()).toContain(`bootout gui/${process.getuid!()}/com.phone2skydive.tunnel`);
  expect(args(job("com.phone2skydive.host")).slice(2)).toEqual(["--awake", "--lan"]);
});

test("start is fine when the service is already running", () => {
  const { code, out } = p2s(["start"], { FAIL_BOOTSTRAP: "5" });
  expect(code).toBe(0);
  expect(out).toContain("com.phone2skydive.host:");
});

test("uninstall removes both jobs", () => {
  expect(p2s(["uninstall"]).code).toBe(0);
  expect(existsSync(join(home, "Library/LaunchAgents/com.phone2skydive.host.plist"))).toBe(false);
  expect(existsSync(join(home, "Library/LaunchAgents/com.phone2skydive.tunnel.plist"))).toBe(false);
});
