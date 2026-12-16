// Each browser profile gets an independent random secret. Only its
// SHA-256 digest is kept on the Mac. Public device IDs cannot sign a request.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

type Device = { id: string; name: string; pairedAt: number; digest: string };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const lifetime = 365 * 24 * 3600;

export function devices(file: string, master: string, now = Date.now) {
  let list: Device[] = [];
  const owner = hash(master);
  if (existsSync(file)) {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (data.owner === owner) list = data.list;
  }
  function save(next: Device[]) {
    const tmp = file + ".new";
    writeFileSync(tmp, JSON.stringify({ owner, list: next }), { mode: 0o600 });
    renameSync(tmp, file);
    list = next;
  }
  const active = (d: Device) => now() - d.pairedAt < lifetime * 1000;
  return {
    all: () => list.filter(active).map(({ id, name, pairedAt }) => ({ id, name, pairedAt })),
    lookup(secret: string) {
      if (!/^[\w-]{43}$/.test(secret)) return;
      const digest = hash(secret);
      return list.find(d => d.digest === digest && active(d))?.id;
    },
    issue(agent: string) {
      const secret = randomBytes(32).toString("base64url");
      const name = /iPhone|iPad|Android|Macintosh|Windows|Linux/i.exec(agent)?.[0] ?? "Browser";
      const device = { id: randomBytes(9).toString("hex"), name, pairedAt: now(), digest: hash(secret) };
      save([...list.filter(active), device]);
      return secret;
    },
    revoke(id: string) { save(list.filter(d => d.id !== id && active(d))); },
  };
}
