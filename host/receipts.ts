import type { Database } from "bun:sqlite";

// Reserve before sending keystrokes. After a crash we cannot tell whether Return
// reached the app, so never replay an unfinished request on our own.
export function receipts(db: Database) {
  db.run("CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, created INTEGER NOT NULL, result TEXT)");
  db.run("DELETE FROM receipts WHERE created < ?", [Date.now() - 7 * 86400000]);
  const pending = new Map<string, Promise<any>>();
  return async (id: string, send: () => Promise<any>) => {
    if (!/^[a-f0-9]{32}$/.test(id)) return { ok: false, error: "bad_id" };
    if (pending.has(id)) return pending.get(id);
    const row = db.query("SELECT result FROM receipts WHERE id=?").get(id) as { result: string | null } | null;
    if (row) return row.result ? JSON.parse(row.result) : { ok: false, error: "unconfirmed" };
    db.run("INSERT INTO receipts (id,created) VALUES (?,?)", [id, Date.now()]);
    const job = Promise.resolve().then(send).then(result => {
      const receipt = result.ok ? { ok: true } : { ok: false, error: result.error };
      db.run("UPDATE receipts SET result=? WHERE id=?", [JSON.stringify(receipt), id]);
      return receipt;
    }).finally(() => pending.delete(id));
    pending.set(id, job);
    return job;
  };
}
