#!/usr/bin/env bun
// Phone2Skydive host: sits on the Mac between the phone's chat page and Skydive.
// It owns the chat history and turns Skydive's activity (reported by `skyctl watch`)
// into text replies. Text is all the phone gets unless "view screen" is switched on;
// then each finished task also brings one screenshot. Never video.
// Everything Skydive-specific lives in skyctl; this file only relays.
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { addresses, localName, nearby } from "./net";
import { devices, lifetime } from "./devices";
import { receipts } from "./receipts";
import { pairingDesk, same } from "./pairing";
import { loadVapid, push, type Subscription, type Vapid } from "./push";

const ROOT = resolve(import.meta.dir, "..");
const SKYCTL = process.env.P2S_SKYCTL ?? join(ROOT, "bin/skyctl");
const WEB = join(ROOT, "web");
const DATA = process.env.P2S_DATA ?? join(homedir(), "Library/Application Support/Phone2Skydive");
const SHOTS = join(DATA, "shots");
mkdirSync(DATA, { recursive: true, mode: 0o700 });
mkdirSync(SHOTS, { recursive: true, mode: 0o700 });

const localZh = /^zh/i.test(process.env.P2S_LANG || process.env.LC_ALL || process.env.LANG || "en");
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const option = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

// Two ways for a phone to reach this Mac.
//   lan    straight over the Wi-Fi both are on: plain HTTP, no other machine involved.
//          The host listens on every interface and answers only its own networks.
//   relay  through an HTTPS server of your own that reaches back here down an SSH
//          tunnel. The host listens on this Mac alone; the tunnel is the only way in.
// With neither flag only this Mac can open the page, which is enough to develop on.
const PUBLIC_URL = option("--public-url")?.replace(/\/$/, "");
if (flag("--lan") && PUBLIC_URL) {
  console.error(localZh ? "--lan 和 --public-url 是两种连接方式，只能选一种。" : "Choose either --lan or --public-url.");
  process.exit(1);
}
const LINK = flag("--lan") ? "lan" : PUBLIC_URL ? "relay" : "local";
const PORT = Number(option("--port") ?? process.env.P2S_PORT ?? 8765);
const HOST = option("--host") ?? (LINK === "lan" ? "::" : "127.0.0.1"); // "::" takes IPv4 as well

// ---------- settings ----------

// Skydive answers by drawing on the Mac's screen, which the phone never sees. Its task
// title, though, is plain text in the local task store. So every message asks it to
// put what it has to say there, marked as an answer or as something it needs from us.
const REPLY = "回复：", ASK = "请求：";
const EN_HINT = "Use the task title for a short reply prefixed with Reply: or, if you need my input, Request: followed by your question.";
const DEFAULT_HINT = `完成后把任务标题设为「${REPLY}」加上给我的简短答复；需要我确认或补充信息时，标题写「${ASK}」加上要我做的事。`;

// Changed from the phone's settings sheet or with ./p2s on the Mac; kept in config.json.
type Settings = {
  view: boolean; // send one screenshot back when a task finishes
  hint: boolean; // ask Skydive for a text answer
  hintText: string; // custom wording for that request; empty means DEFAULT_HINT
  awake: boolean; // keep the Mac from sleeping while the host runs
  paused: boolean; // refuse instructions from phones until resumed
};
const settingsFile = join(DATA, "config.json");
const settings: Settings = { view: false, hint: !flag("--no-hint"), hintText: option("--hint") ?? "", awake: flag("--awake"), paused: false };
try { Object.assign(settings, pick(JSON.parse(readFileSync(settingsFile, "utf8")))); } catch {}

function pick(input: any): Partial<Settings> {
  const out: Partial<Settings> = {};
  for (const key of ["view", "hint", "awake", "paused"] as const) if (typeof input?.[key] === "boolean") out[key] = input[key];
  if (typeof input?.hintText === "string" && input.hintText.length <= 300) out.hintText = input.hintText.replace(/\s+/g, " ").trim();
  return out;
}

let screenOK = true; // false once we learn the Mac may not take screenshots
let caffeinate: ReturnType<typeof Bun.spawn> | null = null;
function keepAwake() {
  if (settings.awake && !caffeinate) caffeinate = Bun.spawn(["caffeinate", "-dims", "-w", String(process.pid)]);
  if (!settings.awake && caffeinate) { caffeinate.kill(); caffeinate = null; }
}
const publicSettings = () => ({ ...settings, screen: screenOK });
async function changeSettings(input: unknown) {
  Object.assign(settings, pick(input));
  writeFileSync(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 });
  keepAwake();
  screenOK = !settings.view || !!(await skyctl(["status"])).screen_recording || !existsSync(SKYCTL);
  broadcast("settings", publicSettings());
  return publicSettings();
}

// ---------- pairing ----------

process.umask(0o077);
const tokenFile = join(DATA, "token");
function writeToken() {
  writeFileSync(tokenFile, randomBytes(24).toString("base64url"), { mode: 0o600 });
  chmodSync(tokenFile, 0o600);
  return readFileSync(tokenFile, "utf8").trim();
}
let TOKEN = !existsSync(tokenFile) || flag("--new-token") ? writeToken() : readFileSync(tokenFile, "utf8").trim();

let registry = devices(join(DATA, "devices.json"), TOKEN);
const matches = (candidate: string | null | undefined) => !!candidate && same(candidate, TOKEN);
// Over HTTPS the cookie is "__Host-p2s": browsers refuse to let any other host, a
// sibling subdomain included, set or overwrite a cookie with that prefix.
function cookies(req: Request) {
  return (req.headers.get("cookie") ?? "").split(";").map((part) => part.trim().split("="))
    .filter(([name]) => name === "p2s" || name === "__Host-p2s").map(([, ...value]) => value.join("="));
}
// Local administration uses the Mac key over loopback, never a phone cookie.
function identity(req: Request, peer: string) {
  if (["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)
      && !req.headers.has("x-forwarded-host") && !req.headers.has("x-forwarded-proto")
      && matches(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""))) return "mac";
  for (const value of cookies(req)) {
    const id = registry.lookup(value);
    if (id) return id;
  }
  return null;
}
// Only the relay's word is taken for what the phone actually asked for; on the local
// network anyone could claim to be one.
const relayed = (req: Request, name: string) => (LINK === "relay" ? req.headers.get(name) : null);
function cookieHeader(req: Request, url: URL, value: string, maxAge: number) {
  const secure = url.protocol === "https:" || relayed(req, "x-forwarded-proto") === "https";
  return `${secure ? "__Host-p2s" : "p2s"}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

// A new phone scans the QR code, which carries a ticket. A phone already on the Home
// Screen cannot scan its way back in, because its start address is fixed, so it types
// the six-digit code instead. See pairing.ts for how long each lasts.
const desk = pairingDesk();
const qrFile = join(DATA, "pair.png");
function offerPairing() {
  const { code, ticket } = desk.offer();
  return { code, url: `${base()}/?p=${ticket}` };
}
function admitted(how: string) {
  rmSync(qrFile, { force: true }); // the QR code it showed is spent
  console.log(localZh ? `一台手机完成了配对（${how}）` : "Browser paired.");
}

// Disconnect: a new key, so every paired phone has to pair again.
function disconnectAll() {
  TOKEN = writeToken();
  registry = devices(join(DATA, "devices.json"), TOKEN);
  desk.close();
  rmSync(qrFile, { force: true });
  for (const client of clients.keys()) { try { client.close(); } catch {} }
  clients.clear();
  saveSubscriptions({});
}

// ---------- chat store ----------

type Message = {
  id: number;
  role: "me" | "sky" | "info";
  text: string; // a reply that starts with ASK is Skydive asking for something
  status: "working" | "done" | "stopped" | "failed";
  shot: string | null; // file under /shots, only while "view screen" is on
  note: string | null; // what Skydive is doing right now, while status is "working"
  action: string | null; // JSON: a button the phone may offer under an info message
  ts: number;
};

const db = new Database(join(DATA, "chat.sqlite3"));
db.run(`CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'done', shot TEXT, note TEXT, action TEXT, ts REAL NOT NULL)`);
const sendOnce = receipts(db);
const COLUMNS = "id, role, text, status, shot, note, action, ts";
const getMessage = (id: number) => db.query(`SELECT ${COLUMNS} FROM messages WHERE id=?`).get(id) as Message | null;
function addMessage(role: Message["role"], text: string, extra: Partial<Message> = {}) {
  const { lastInsertRowid } = db.run(
    "INSERT INTO messages (role,text,status,note,action,ts) VALUES (?,?,?,?,?,?)",
    [role, text, extra.status ?? "done", extra.note ?? null, extra.action ?? null, Date.now() / 1000],
  );
  const message = getMessage(Number(lastInsertRowid))!;
  broadcast("message", message);
  return message;
}
function updateMessage(id: number, patch: Partial<Message>) {
  const keys = Object.keys(patch) as (keyof Message)[];
  db.run(`UPDATE messages SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`, [...keys.map((k) => patch[k] as any), id]);
  const message = getMessage(id);
  if (message) broadcast("message", message); // gone if the history was cleared mid-task
}
function recent(before = Number.MAX_SAFE_INTEGER, limit = 60) {
  return (db.query(`SELECT ${COLUMNS} FROM messages WHERE id<? ORDER BY id DESC LIMIT ?`).all(before, limit) as Message[]).reverse();
}
function clearHistory() {
  db.run("DELETE FROM messages");
  for (const file of readdirSync(SHOTS)) { try { unlinkSync(join(SHOTS, file)); } catch {} }
  if (turn) {
    turn.id = addMessage("sky", "", { status: "working" }).id; // keep following the running task
    keepTurn();
  }
  broadcast("cleared", { messages: recent() });
}

// ---------- live connections ----------

// Each open page holds one stream, tagged with the id of the phone it runs on.
const encoder = new TextEncoder();
const clients = new Map<ReadableStreamDefaultController<Uint8Array>, string>();
function revoke(id: string) {
  registry.revoke(id);
  subscribe(id, null);
  for (const [client, owner] of clients) if (owner === id) {
    clients.delete(client);
    try { client.close(); } catch {}
  }
}
function frame(event: string, data: unknown) {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function broadcast(event: string, data: unknown) {
  const bytes = frame(event, data);
  for (const client of clients.keys()) {
    try { client.enqueue(bytes); } catch { clients.delete(client); }
  }
}
setInterval(() => broadcast("ping", 0), 15_000);

// ---------- notifications ----------

// A phone that asked for it gets a notification when a task ends while the app is
// off its screen. The page closes its stream the moment it is hidden, so "no stream
// from this phone" is how the host knows.
const CONTACT = "https://github.com/tuzengji/Phone2Skydive"; // the push service wants a contact for the sender
const subscriptionsFile = join(DATA, "push.json");
let subscriptions: Record<string, Subscription> = {};
try { subscriptions = JSON.parse(readFileSync(subscriptionsFile, "utf8")); } catch {}
function saveSubscriptions(next = subscriptions) {
  subscriptions = next;
  writeFileSync(subscriptionsFile, JSON.stringify(subscriptions), { mode: 0o600 });
}
let vapid: Promise<Vapid> | null = null;
const vapidKeys = () => (vapid ??= loadVapid(join(DATA, "vapid.json")));

function subscribe(device: unknown, sub: any) {
  if (typeof device !== "string" || !/^[\w-]{8,64}$/.test(device)) return false;
  const next = { ...subscriptions };
  delete next[device];
  if (sub) {
    const endpoint = typeof sub.endpoint === "string" && URL.parse(sub.endpoint);
    const valid = endpoint && endpoint.protocol === "https:" && !endpoint.port && !endpoint.username && !endpoint.password
      && ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"].includes(endpoint.hostname) && sub.endpoint.length < 1000
      && typeof sub.keys?.p256dh === "string" && typeof sub.keys?.auth === "string";
    if (!valid || Object.keys(next).length >= 20) return false;
    next[device] = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  }
  saveSubscriptions(next);
  return true;
}
async function notify(title: string, body: string) {
  const onScreen = new Set(clients.values());
  for (const [device, sub] of Object.entries(subscriptions)) {
    if (!registry.all().some(d => d.id === device)) { subscribe(device, null); continue; }
    if (onScreen.has(device)) continue;
    const status = await push(await vapidKeys(), sub, { title, body: body.slice(0, 240) }, CONTACT).catch(() => 0);
    if (status === 404 || status === 410) subscribe(device, null);
    else if (status !== 201) console.log(`notification not delivered: ${status || "network error"}`);
  }
}

// ---------- skyctl ----------

async function skyctl(args: string[]): Promise<any> {
  if (!existsSync(SKYCTL)) return { ok: false, error: "helper_missing" };
  const proc = Bun.spawn([SKYCTL, ...args], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  try { return JSON.parse(out.trim().split("\n").pop() ?? ""); } catch { return { ok: false, error: "helper_failed" }; }
}

// One typing session at a time: two sends interleaving their keystrokes would garble both.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

const PLACEHOLDER = "Control computer";
const sky = {
  online: false,
  reason: "starting" as string | null, // why it is offline
  state: "idle",
  voice: "off",
  locked: false,
  notices: [] as string[],
  prompts: [] as string[], // Skydive's own buttons the phone may press
};

type Turn = {
  id: number; // the reply message being filled in
  afterTask: number; // tasks with a higher id belong to this turn
  title: string; // newest non-empty title among them
  busy: boolean; // Skydive has been seen working on this turn
  startedAt: number;
  zh: boolean;
  stopped: boolean;
  lost?: string; // why the helper went away, while there is still hope it comes back
  timer?: ReturnType<typeof setTimeout>; // settles the turn when it fires
  wait?: number; // how long that timer was set for
};
let turn: Turn | null = null;
const canonical = (title: string) => title.trim().replace(/^reply\s*[:：]\s*/i, REPLY).replace(/^request\s*[:：]\s*/i, ASK);
const marked = (title: string) => (title.startsWith(REPLY) || title.startsWith(ASK)) && !!title.slice(REPLY.length).trim();

// Skydive goes on working whatever happens to this process, so the turn in progress is
// kept on disk too. A host that restarts mid-task takes the same reply up again.
const turnFile = join(DATA, "turn.json");
function keepTurn() {
  if (!turn) return rmSync(turnFile, { force: true });
  const { id, afterTask, startedAt, stopped, zh } = turn;
  writeFileSync(turnFile, JSON.stringify({ id, afterTask, startedAt, stopped, zh }), { mode: 0o600 });
}
try {
  const saved = JSON.parse(readFileSync(turnFile, "utf8"));
  if (getMessage(saved.id)?.status === "working" && Date.now() - saved.startedAt < 30 * 60_000) {
    turn = { id: saved.id, afterTask: saved.afterTask, title: "", busy: true, startedAt: saved.startedAt, stopped: !!saved.stopped, zh: saved.zh ?? true };
  }
} catch {}
// Any other reply still marked as running belongs to a turn nobody is following.
db.run("UPDATE messages SET status='stopped', note=NULL WHERE status='working' AND id<>?", [turn?.id ?? 0]);
keepTurn();

// Settle the turn after `wait` ms, unless something sooner is already set.
function settleIn(wait: number) {
  if (!turn || (turn.timer && wait >= turn.wait!)) return;
  clearTimeout(turn.timer);
  Object.assign(turn, { wait, timer: setTimeout(finishTurn, wait) });
}
// How long the helper may be away before the turn is settled without it. It restarts
// in three seconds; relaunching Skydive takes longer.
const GRACE = Number(process.env.P2S_GRACE ?? 20_000);
const LOST = "和 Skydive 的联系断了，不确定这条有没有执行完。先在 Mac 上确认，再决定要不要重发。";

function onWatch(event: any) {
  if (event.error) return setOffline(event.error);
  const next = {
    online: true,
    reason: null,
    state: event.state as string,
    voice: event.voice as string,
    locked: !!event.locked,
    notices: (event.texts as string[]).filter((t) => t !== PLACEHOLDER),
    prompts: (event.buttons as string[]).filter((b) => b === "Continue" || b === "Retry"),
  };
  if (JSON.stringify(next) !== JSON.stringify(sky)) {
    Object.assign(sky, next);
    broadcast("sky", sky);
  }
  if (!turn) return;
  if (turn.lost) { // the helper is back
    clearTimeout(turn.timer);
    Object.assign(turn, { lost: undefined, timer: undefined, wait: undefined });
  }

  if (event.task?.id > turn.afterTask && event.task.title) turn.title = canonical(event.task.title);
  // A marked title is the final answer; until then a title is just a progress line.
  const note = turn.title && !marked(turn.title) ? turn.title : null;
  if (note !== getMessage(turn.id)?.note) updateMessage(turn.id, { note });

  if (event.state !== "idle") {
    turn.busy = true;
    clearTimeout(turn.timer);
    turn.timer = undefined;
  } else {
    // The answer reaches the title as the task closes, sometimes a moment after
    // Skydive goes idle. Finish as soon as it is there; without one, wait a little.
    // Idle before any work was seen may only mean Skydive has yet to start.
    settleIn(marked(turn.title) ? 250 : turn.busy ? 1500 : idleLimit(turn));
  }
}
// A turn Skydive never visibly starts on is settled ten seconds after it was sent.
const idleLimit = (t: Turn) => Math.max(1500, 10_000 - (Date.now() - t.startedAt));

async function finishTurn() {
  const done = turn;
  if (!done) return;
  turn = null;
  keepTurn();
  // Read the store once more: the watcher only ever shows the newest task, and a turn
  // that was steered mid-way spans several.
  const tasks: any[] = (await skyctl(["tasks", "--after", String(done.afterTask), "--limit", "20"])).tasks ?? [];
  const titles = tasks.map((t) => canonical(String(t.title ?? ""))).filter(Boolean); // newest first
  const answer = titles.find(marked) ?? (marked(done.title) ? done.title : undefined);
  const title = answer ?? titles[0] ?? done.title;
  // A task closing without a title is not evidence that it succeeded.
  const lost = (!!done.lost && !answer) || !title || (!answer && (title.startsWith(REPLY) || title.startsWith(ASK)));
  const failed = lost || tasks[0]?.reason === "failed" || tasks[0]?.state === "failed";
  let shot: string | null = null;
  if (settings.view) {
    const name = `${done.id}-${Date.now()}.jpg`;
    const taken = (await skyctl(["shot", join(SHOTS, name), "--max", "1280", "--quality", "0.6"])).ok;
    if (taken) shot = name;
    if (taken !== screenOK) { screenOK = !!taken; broadcast("settings", publicSettings()); }
    for (const old of readdirSync(SHOTS).sort((a, b) => parseInt(b) - parseInt(a)).slice(100)) {
      try { unlinkSync(join(SHOTS, old)); } catch {}
    }
  }
  const text = lost && !done.stopped ? (done.zh ? LOST : "No reply received. Check the Mac before sending again.") : title.startsWith(REPLY) ? title.slice(REPLY.length).trim() : title;
  updateMessage(done.id, { shot, text, status: done.stopped ? "stopped" : failed ? "failed" : "done", note: null });
  // Stopping was the user's own doing; everything else is news.
  if (!done.stopped) {
    const asks = text.startsWith(ASK);
    notify(asks ? (done.zh ? "Skydive 在等你" : "Skydive needs your input") : "Phone2Skydive", asks ? text.slice(ASK.length).trim() : text || (failed ? "没有完成" : "完成")).catch(() => {});
  }
}

function setOffline(reason: string) {
  if (sky.online || sky.reason !== reason) {
    Object.assign(sky, { online: false, reason, state: "idle", notices: [], prompts: [] });
    broadcast("sky", sky);
  }
  // Skydive may be working still, or have finished, with nobody watching. Give the
  // helper time to return; after that the task store has the last word.
  if (turn && !turn.lost) {
    clearTimeout(turn.timer);
    Object.assign(turn, { lost: reason, wait: GRACE, timer: setTimeout(finishTurn, GRACE) });
  }
}

let watcher: ReturnType<typeof Bun.spawn> | null = null;
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => { watcher?.kill(); process.exit(0); });

async function watch() {
  for (;;) {
    if (!existsSync(SKYCTL)) {
      setOffline("helper_missing");
    } else {
      const proc = (watcher = Bun.spawn([SKYCTL, "watch", "--interval", "350"], { stdout: "pipe", stderr: "ignore" }));
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of proc.stdout) {
        buffer += decoder.decode(chunk, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 1);
          try { onWatch(JSON.parse(line)); } catch {}
        }
      }
      await proc.exited;
      if (sky.online) setOffline("helper_stopped");
    }
    await Bun.sleep(3000);
  }
}

function explain(error: string, detail: any, zh: boolean): string {
  if (!zh) {
    const messages: Record<string,string> = {
      skydive_not_running: "Open Skydive in ChatGPT on your Mac.",
      multiple_skydive_instances: "Keep just one copy of Skydive open.",
      accessibility_denied: "Allow Phone2Skydive under Privacy & Security → Accessibility.",
      composer_unavailable: "Could not open the Skydive input.",
      draft_present: "Skydive has an unsent draft. Replace it?",
      draft_mismatch: "Could not verify the text on your Mac. Check it before retrying.",
      not_submitted: "Could not confirm delivery. Check the Mac before retrying.",
      bad_text: "This message is too long or contains unsupported characters.",
      paused: "Remote control is paused. Resume it in settings.",
      starting: "The Mac service is starting. Try again in a moment.",
      helper_stopped: "The Mac helper stopped. Try again in a moment.",
      helper_missing: "The Mac helper is missing. Reinstall Phone2Skydive.",
    };
    return messages[error] ?? "Check Skydive on your Mac before retrying.";
  }
  switch (error) {
    case "skydive_not_running": return "Mac 上的 Skydive 没有打开。在 ChatGPT 里启动 Skydive 后再发。";
    case "multiple_skydive_instances": return "Mac 上开了不止一个 Skydive，只留一个。";
    case "accessibility_denied": return "Mac 上还没给 Phone2Skydive 开“辅助功能”权限，无法替你输入。";
    case "composer_unavailable": return "打不开 Skydive 的输入框。";
    case "draft_present": return `Skydive 输入框里有一段没发出的草稿：“${detail?.draft ?? ""}”`;
    case "draft_mismatch":
    case "not_submitted": return "这条没能送进 Skydive，已撤回，可以重发。";
    case "bad_text": return "这条消息发不了：太长，或含有无法输入的字符。";
    case "starting":
    case "helper_stopped": return "Mac 端正在启动，过几秒重发。";
    case "helper_missing": return "Mac 端的 skyctl 还没编译，运行 ./run.sh。";
    case "nothing_to_stop": return "当前没有正在执行的任务。";
    case "paused": return "远程操控已暂停，这条没有发给 Skydive。在设置里恢复后再发。";
    default: return `Mac 端出错：${error}`;
  }
}

// ---------- actions ----------

// mode "retry" sends a message whose bubble is already in the thread; "replace" does
// the same and first clears whatever draft is sitting in Skydive's composer.
type SendMode = "new" | "retry" | "replace";
function send(raw: string, mode: SendMode, zh: boolean, allowed: () => boolean) {
  return exclusive(async () => {
    if (!allowed()) return { ok: false, error: "unpaired" };
    const text = raw.replace(/\s*\n+\s*/g, " ").trim();
    if (!text) return { ok: false, error: "bad_text" };
    if (mode === "new") addMessage("me", text);
    const blocked = settings.paused ? "paused" : !sky.online ? (sky.reason ?? "skydive_not_running") : null;
    const hint = settings.hint ? settings.hintText || (zh ? DEFAULT_HINT : EN_HINT) : "";
    const typed = hint ? `${text} ${hint}` : text;
    const result = blocked ? { ok: false, error: blocked } : await skyctl(mode === "replace" ? ["send", typed, "--replace"] : ["send", typed]);
    if (!result.ok) {
      const offer = result.error === "draft_present" ? { label: zh ? "清掉草稿并发送" : "Replace draft and send", text, mode: "replace" }
        : result.error === "bad_text" ? null : { label: zh ? "重发" : "Retry", text, mode: "retry" };
      addMessage("info", explain(result.error, result, zh), { action: offer && JSON.stringify(offer) });
      return { ok: false, error: result.error };
    }
    // The helper reports only changes. Whatever Skydive did while the message was being
    // typed has been reported already, so start from the state last seen.
    const busy = sky.state !== "idle";
    if (turn) {
      // A message sent mid-task steers the same task: keep filling the same reply.
      clearTimeout(turn.timer);
      Object.assign(turn, { timer: undefined, wait: undefined, busy, zh, startedAt: Date.now() });
    } else {
      const reply = addMessage("sky", "", { status: "working" });
      turn = { id: reply.id, afterTask: result.after_task ?? 0, title: "", busy, startedAt: Date.now(), stopped: false, zh };
    }
    keepTurn();
    if (!busy) settleIn(idleLimit(turn));
    return { ok: true };
  });
}

// Stopping works even while paused: it only ever makes the Mac do less.
function stop() {
  return exclusive(async () => {
    const result = await skyctl(["stop"]);
    if (result.ok && turn) {
      turn.stopped = true;
      keepTurn();
    }
    return result;
  });
}

// ---------- http ----------

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
};
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

// The page's files are addressed by a hash of their content: the phone keeps them for
// good, and opening the app again costs one small request. Edits under web/ are picked
// up without a restart.
type Asset = { mtime: number; version: string; raw: Buffer; gzip: Uint8Array | null };
const assets = new Map<string, Asset>();
function asset(name: string): Asset | null {
  const file = join(WEB, name);
  let mtime: number;
  try { mtime = statSync(file).mtimeMs; } catch { return null; }
  let hit = assets.get(name);
  if (hit?.mtime !== mtime) {
    const raw = readFileSync(file);
    hit = { mtime, version: Bun.hash(raw).toString(36), raw, gzip: name.endsWith(".png") ? null : Bun.gzipSync(raw) };
    assets.set(name, hit);
  }
  return hit;
}
const gzipped = (req: Request) => /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "");
const PAGE_HEADERS = {
  "Content-Type": TYPES[".html"], "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  idleTimeout: 255,
  maxRequestBodySize: 64 * 1024, // the longest message is a few kilobytes; the relay's nginx has the same cap
  async fetch(req, server) {
    // Pairing decides who may talk; this decides who may even knock. In relay mode the
    // only caller is this Mac's own end of the tunnel.
    const peer = server.requestIP(req)?.address ?? "";
    if (!nearby(peer)) return new Response("Forbidden", { status: 403 });
    const url = new URL(req.url);
    const path = url.pathname;
    const post = req.method === "POST";
    const scanned = req.method === "GET" && path === "/" && desk.redeemTicket(url.searchParams.get("p"));
    if (scanned) admitted("二维码");
    const owner = identity(req, peer);
    const admin = owner === "mac";

    if (path === "/") {
      const html = asset("index.html")!.raw.toString("utf8")
        .replace(/(href|src)="\/([\w.-]+\.(?:css|js|png))"/g, (_, attr, name) => `${attr}="/${name}?v=${asset(name)?.version}"`);
      const headers = new Headers(PAGE_HEADERS);
      if (scanned && !owner) {
        headers.set("Set-Cookie", cookieHeader(req, url, registry.issue(req.headers.get("user-agent") ?? ""), lifetime));
      }
      if (!gzipped(req)) return new Response(html, { headers });
      headers.set("Content-Encoding", "gzip");
      return new Response(Bun.gzipSync(html), { headers });
    }
    if (path === "/manifest.webmanifest") {
      // A separate Home Screen cookie jar can use the one-time numeric code.
      const manifest = JSON.parse(readFileSync(join(WEB, "manifest.webmanifest"), "utf8"));
      return new Response(JSON.stringify(manifest), { headers: { "Content-Type": TYPES[".webmanifest"], "Cache-Control": "no-store" } });
    }
    if (/^\/[\w.-]+\.(js|css|png|svg)$/.test(path)) {
      const file = asset(path.slice(1));
      if (!file) return new Response("Not found", { status: 404 });
      const etag = `"${file.version}"`;
      const headers: Record<string, string> = {
        "Content-Type": TYPES[extname(path)], ETag: etag, Vary: "Accept-Encoding",
        "Cache-Control": url.searchParams.get("v") === file.version ? "public, max-age=31536000, immutable" : "no-cache",
      };
      if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
      if (!file.gzip || !gzipped(req)) return new Response(file.raw, { headers });
      return new Response(file.gzip, { headers: { ...headers, "Content-Encoding": "gzip" } });
    }

    if (post) {
      // The cookie is SameSite=Strict; this also refuses a cross-site form that slips through.
      const origin = req.headers.get("origin");
      const host = relayed(req, "x-forwarded-host") ?? req.headers.get("host");
      if (origin && URL.parse(origin)?.host !== host) return json({ error: "cross_origin" }, 403);
    }
    // Nothing an unpaired caller sends is read, except the code it offers to pair with.
    const pairs = post && path === "/api/pair";
    if (!owner && !pairs) return json({ error: "unpaired" }, 401);
    if (!admin && ["/api/devices", "/api/revoke", "/api/pair-code", "/api/disconnect"].includes(path)) return json({ error: "mac_only" }, 403);
    const sent = post ? await req.json().catch(() => null) : null;
    const body = sent && typeof sent === "object" ? sent : {};

    // Authorization may have changed while reading the request body.
    if (post && !pairs && identity(req, peer) !== owner) return json({ error: "unpaired" }, 401);
    if (pairs) {
      if (!desk.redeemCode(body.code)) return json({ ok: false, error: "bad_code" }, 403);
      admitted("配对码");
      const secret = registry.issue(req.headers.get("user-agent") ?? "");
      return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(req, url, secret, lifetime) });
    }

    if (path === "/api/events") {
      server.timeout(req, 0);
      let self: ReadableStreamDefaultController<Uint8Array>;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            self = controller;
            clients.set(controller, owner!);
            controller.enqueue(frame("hello", { link: LINK, sky, settings: publicSettings(), messages: recent() }));
          },
          cancel() { clients.delete(self); },
        }),
        { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } },
      );
    }
    if (path.startsWith("/shots/")) {
      const name = path.slice(7);
      const file = Bun.file(join(SHOTS, name));
      if (!/^\d+-\d+\.jpg$/.test(name) || !(await file.exists())) return new Response("Not found", { status: 404 });
      return new Response(file, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" } });
    }
    if (path === "/api/messages") {
      return json({ messages: recent(Number(url.searchParams.get("before")) || undefined, 40) });
    }
    if (path === "/api/status") {
      const count = (db.query("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n;
      // finishTurn may be resolving the last reply after the active turn was detached.
      const working = !!turn || !!db.query("SELECT id FROM messages WHERE status='working' ORDER BY id DESC LIMIT 1").get();
      return json({ link: LINK, url: base(), also: spare(), sky, settings: publicSettings(), phones: clients.size, notified: Object.keys(subscriptions).length, messages: count, working });
    }
    if (path === "/api/devices") return json({ devices: registry.all().map(d => ({ ...d, online: [...clients.values()].includes(d.id) })) });
    if (path === "/api/push-key") return json({ key: (await vapidKeys()).publicKey });
    if (post) {
      if (path === "/api/logout" && !admin) {
        revoke(owner!);
        return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(req, url, "", 0) });
      }
      if (path === "/api/revoke") {
        if (!registry.all().some(d => d.id === body.id)) return json({ ok: false }, 404);
        revoke(body.id);
        return json({ ok: true });
      }
      if (path === "/api/send") {
        if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 1500) return json({ ok: false, error: "bad_text" }, 400);
        const job = () => send(body.text, ["retry", "replace"].includes(body.mode) ? body.mode : "new", body.lang === "zh", () => identity(req, peer) === owner);
        return json(await (body.id === undefined ? job() : sendOnce(body.id, job)));
      }
      if (path === "/api/push") return json({ ok: LINK === "relay" && !admin && subscribe(owner, body.subscription) });
      if (path === "/api/stop") return json(await stop());
      if (path === "/api/press") return json(await exclusive(() => settings.paused || identity(req, peer) !== owner
        ? { ok: false, error: "paused" } : skyctl(["press", String(body.name)])));
      if (path === "/api/settings") return json({ ok: true, settings: await changeSettings(body) });
      if (path === "/api/clear") return (clearHistory(), json({ ok: true }));
      if (path === "/api/pair-code") return json({ ok: true, link: LINK, also: spare(), ...offerPairing() });
      if (path === "/api/disconnect") {
        disconnectAll();
        return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(req, url, "", 0) });
      }
    }
    return json({ error: "not_found" }, 404);
  },
});

// ---------- startup ----------

// Where phones find this Mac. On the local network that is its Bonjour name, which
// outlives a change of address; the address itself is the spare, for a network where
// names do not resolve.
const mdns = LINK === "lan" ? localName() : null;
const at = (host: string) => `http://${host.includes(":") ? `[${host}]` : host}:${server.port}`;
const base = () => PUBLIC_URL ?? at(LINK === "lan" ? mdns ?? addresses()[0] ?? "127.0.0.1" : HOST);
const spare = () => (LINK === "lan" && mdns ? addresses().map(at) : []);

const modes = localZh ? {lan:"同一 Wi-Fi 直连",relay:"经服务器中转",local:"仅本机"} : {lan:"Same Wi-Fi",relay:"HTTPS relay",local:"Mac only"};
console.log(`Phone2Skydive  ${base()}  ${modes[LINK]}`);
for (const url of spare()) console.log(localZh ? "备用地址" : "Fallback", url);
console.log(localZh ? "配对" : "Pair", "./p2s pair");
if (LINK === "local") console.log(localZh ? "手机连接需要 --lan 或 --public-url。" : "For a phone, use --lan or --public-url.");

if (flag("--pair") && existsSync(SKYCTL)) {
  const { code, url } = offerPairing();
  if ((await skyctl(["qr", url, qrFile])).ok && process.stdout.isTTY) Bun.spawn(["open", qrFile]);
  console.log(localZh ? `配对码        ${code}（5 分钟内有效）` : `Pairing code: ${code} (5 minutes)`);
}
keepAwake();
watch();
