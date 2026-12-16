// scripts/relay.sh against a pretend server: `ssh` runs each remote command here, inside
// a scratch directory that stands for the server's disk, with stand-ins for nginx,
// certbot, openssl and systemctl. No real server is contacted.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../scripts/relay.sh");
const top = realpathSync(mkdtempSync(join(tmpdir(), "p2s-relay-")));
afterAll(() => rmSync(top, { recursive: true, force: true }));

const shims = join(top, "shims");
mkdirSync(shims);
const shim = (name: string, body: string) => { writeFileSync(join(shims, name), `#!/bin/sh\n${body}\n`); chmodSync(join(shims, name), 0o755); };
// "ssh -o BatchMode=yes HOST COMMAND": run COMMAND with the server's paths moved under $BOX.
shim("ssh", `for last; do :; done
echo "$last" >> "$BOX/ssh.log"
exec sh -c "$(printf '%s' "$last" | sed -e "s#/etc/#$BOX/etc/#g" -e "s#/var/www#$BOX/var/www#g")"`);
// Fails like the real one when an enabled site names a certificate file that is not there.
shim("nginx", `[ -f "$BOX/nginx-rejects" ] && { echo "nginx: [emerg] unknown directive" >&2; exit 1; }
for conf in "$BOX"/etc/nginx/sites-enabled/*.conf; do
  [ -f "$conf" ] || continue
  for file in $(sed -n 's/^ *ssl_certificate\\(_key\\)\\{0,1\\} \\(.*\\);/\\2/p' "$conf"); do
    [ -f "$BOX$file" ] || { echo "nginx: [emerg] cannot load certificate $file" >&2; exit 1; }
  done
done
echo "nginx: configuration file test is successful" >&2`);
shim("systemctl", `echo "$@" >> "$BOX/systemctl.log"`);
// Issues a "certificate" that is just the domain's name; the openssl stand-in reads it back.
shim("certbot", `echo "$@" >> "$BOX/certbot.log"
[ -f "$BOX/certbot-fails" ] && { echo "Certbot failed to authenticate some domains" >&2; exit 1; }
while [ $# -gt 0 ]; do [ "$1" = -d ] && domain=$2; shift; done
mkdir -p "$BOX/etc/letsencrypt/live/phone2skydive"
echo "$domain" > "$BOX/etc/letsencrypt/live/phone2skydive/fullchain.pem"
echo key > "$BOX/etc/letsencrypt/live/phone2skydive/privkey.pem"`);
shim("openssl", `while [ $# -gt 0 ]; do [ "$1" = -in ] && file=$2; shift; done
[ -f "$file" ] && echo "            X509v3 Subject Alternative Name: DNS:$(cat "$file")" || exit 1`);

let box = "";
beforeEach(() => {
  box = mkdtempSync(join(top, "server-"));
  for (const dir of ["etc/nginx/sites-available", "etc/nginx/sites-enabled", "etc/letsencrypt"]) mkdirSync(join(box, dir), { recursive: true });
});
function relay(args: string[], env: Record<string, string> = {}) {
  const run = Bun.spawnSync(["/bin/zsh", SCRIPT, ...args], { env: { PATH: `${shims}:/usr/bin:/bin`, BOX: box, ...env } });
  return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
}
const log = (name: string) => (existsSync(join(box, name)) ? readFileSync(join(box, name), "utf8").trim().split("\n") : []);
const site = () => readFileSync(join(box, "etc/nginx/sites-enabled/phone2skydive.conf"), "utf8"); // through the link, as nginx reads it
const https = (conf: string) => /^\s*listen 443 ssl/m.test(conf);
const loads = () => Bun.spawnSync([join(shims, "nginx"), "-t"], { env: { BOX: box, PATH: "/usr/bin:/bin" } }).exitCode === 0;

test("sets up a server that has never run certbot", () => {
  const { code, out } = relay(["sky.example.com", "my-server"]);
  expect(code).toBe(0);
  expect(out).toContain("relay ready: https://sky.example.com -> my-server:127.0.0.1:18765");
  expect(https(site())).toBe(true);
  expect(site()).toContain("server_name sky.example.com;");
  expect(site()).toContain("proxy_pass http://127.0.0.1:18765;");
  expect(site()).not.toContain("__");
  expect(log("certbot.log")).toHaveLength(1);
  expect(log("certbot.log")[0]).toContain("-d sky.example.com --cert-name phone2skydive -n --agree-tos --register-unsafely-without-email");
  expect(log("systemctl.log")).toEqual(["reload nginx", "reload nginx"]); // once for port 80, once with HTTPS
  expect(existsSync(join(box, "etc/nginx/sites-available/phone2skydive.conf.before"))).toBe(false);
  expect(loads()).toBe(true);
});

test("uses the address given for Let's Encrypt, and an account that is already there", () => {
  relay(["sky.example.com", "my-server"], { P2S_EMAIL: "admin@example.com" });
  expect(log("certbot.log")[0]).toContain("--agree-tos -m admin@example.com --renew-with-new-domains");

  box = mkdtempSync(join(top, "server-"));
  for (const dir of ["etc/nginx/sites-available", "etc/nginx/sites-enabled", "etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory/abc"]) mkdirSync(join(box, dir), { recursive: true });
  writeFileSync(join(box, "etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory/abc/regr.json"), "{}");
  expect(relay(["sky.example.com", "my-server"]).code).toBe(0);
  expect(log("certbot.log")[0]).toContain("--agree-tos --renew-with-new-domains"); // no registration asked for
});

test("run again, it leaves the certificate alone; given another domain, it gets a new one", () => {
  relay(["sky.example.com", "my-server", "19000"]);
  expect(relay(["sky.example.com", "my-server", "19000"]).code).toBe(0);
  expect(log("certbot.log")).toHaveLength(1);
  expect(site()).toContain("proxy_pass http://127.0.0.1:19000;");

  expect(relay(["other.example.com", "my-server"]).code).toBe(0);
  expect(log("certbot.log")).toHaveLength(2);
  expect(log("certbot.log")[1]).toContain("-d other.example.com");
  expect(site()).toContain("server_name other.example.com;");
  expect(loads()).toBe(true);
});

test("when certbot fails it stops, says so, and leaves a config nginx can load", () => {
  writeFileSync(join(box, "certbot-fails"), "");
  const { code, out } = relay(["sky.example.com", "my-server"]);
  expect(code).toBe(1);
  expect(out).toContain("no certificate for sky.example.com");
  expect(out).not.toContain("relay ready");
  expect(https(site())).toBe(false); // port 80 only: nothing points at a certificate that is not there
  expect(loads()).toBe(true);
});

test("when certbot fails for a new domain, the working site for the old one stays up", () => {
  relay(["sky.example.com", "my-server"]);
  writeFileSync(join(box, "certbot-fails"), "");
  expect(relay(["other.example.com", "my-server"]).code).toBe(1);
  expect(loads()).toBe(true);
});

test("a config nginx rejects is taken back out before anything is reloaded", () => {
  relay(["sky.example.com", "my-server"]);
  const good = site(), reloads = log("systemctl.log").length;
  writeFileSync(join(box, "nginx-rejects"), "");
  const { code, out } = relay(["sky.example.com", "my-server", "19000"]);
  expect(code).toBe(1);
  expect(out).toContain("nginx rejected the new config");
  expect(out).not.toContain("relay ready");
  expect(site()).toBe(good);
  expect(log("systemctl.log")).toHaveLength(reloads);
  expect(existsSync(join(box, "etc/nginx/sites-available/phone2skydive.conf.before"))).toBe(false);
});

test("on a server with no earlier config, a rejected one is removed altogether", () => {
  writeFileSync(join(box, "nginx-rejects"), "");
  expect(relay(["sky.example.com", "my-server"]).code).toBe(1);
  expect(existsSync(join(box, "etc/nginx/sites-enabled/phone2skydive.conf"))).toBe(false);
  expect(existsSync(join(box, "etc/nginx/sites-available/phone2skydive.conf"))).toBe(false);
  expect(log("certbot.log")).toEqual([]);
});

test("refuses a domain or port that is not one, before contacting the server", () => {
  for (const bad of [["sky.example.com; reboot", "my-server"], ["sky.example.com", "my-server", "80; reboot"], ["$(reboot)", "my-server"]]) {
    expect([bad, relay(bad).code]).toEqual([bad, 1]);
  }
  expect(log("ssh.log")).toEqual([]);
});
