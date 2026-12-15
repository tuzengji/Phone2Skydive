#!/usr/bin/env bun
// Phone2Skydive host: sits on the Mac between the phone's chat page and Skydive.
// It owns the chat history and turns Skydive's activity (reported by `skyctl watch`)
// into text replies. Text is all the phone gets unless "view screen" is switched on;
// then each finished task also brings one screenshot. Never video.
// Everything Skydive-specific lives in skyctl; this file only relays.
import { Database } from "bun:sqlite";
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { extname, join, resolve } from "node:path";
import { loadVapid, push, type Subscription, type Vapid } from "./push";

const ROOT = resolve(import.meta.dir, "..");
const SKYCTL = join(ROOT, "bin/skyctl");
const WEB = join(ROOT, "web");
const DATA = process.env.P2S_DATA ?? join(homedir(), "Library/Application Support/Phone2Skydive");
const SHOTS = join(DATA, "shots");
mkdirSync(SHOTS, { recursive: true, mode: 0o700 });

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const option = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const PORT = Number(option("--port") ?? process.env.P2S_PORT ?? 8765);
const HOST = option("--host") ?? (flag("--lan") ? "0.0.0.0" : "127.0.0.1");

// ---------- settings ----------

// Skydive answers by drawing on the Mac's screen, which the phone never sees. Its task
// title, though, is plain text in the local task store. So every message asks it to
// put what it has to say there, marked as an answer or as something it needs from us.
const REPLY = "回复：", ASK = "请求：";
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

const tokenFile = join(DATA, "token");
function writeToken() {
  writeFileSync(tokenFile, randomBytes(24).toString("base64url"), { mode: 0o600 });
  chmodSync(tokenFile, 0o600);
  return readFileSync(tokenFile, "utf8").trim();
}
let TOKEN = !existsSync(tokenFile) || flag("--new-token") ? writeToken() : readFileSync(tokenFile, "utf8").trim();

function matches(candidate: string | null | undefined) {
  if (!candidate) return false;
  const a = Buffer.from(candidate), b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
// Over HTTPS the cookie is "__Host-p2s": browsers refuse to let any other host, a
// sibling subdomain included, set or overwrite a cookie with that prefix.
function cookies(req: Request) {
  return (req.headers.get("cookie") ?? "").split(";").map((part) => part.trim().split("="))
    .filter(([name]) => name === "p2s" || name === "__Host-p2s").map(([, ...value]) => value.join("="));
}
function authed(req: Request, url: URL) {
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return cookies(req).some(matches) || matches(bearer) || matches(url.searchParams.get("k"));
}
function cookieHeader(req: Request, url: URL, value: string, maxAge: number) {
  const secure = url.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  return `${secure ? "__Host-p2s" : "p2s"}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

// A phone that is already on the Home Screen cannot scan its way back in: its start
// address is fixed. `./p2s pair` therefore also shows a six-digit code the phone can
// type. The code works once, for five minutes, and dies after five wrong guesses.
let pairing: { code: string; expires: number; misses: number } | null = null;
function newPairingCode() {
  pairing = { code: String(randomInt(0, 1_000_000)).padStart(6, "0"), expires: Date.now() + 5 * 60_000, misses: 0 };
  return pairing.code;
}
function redeem(code: unknown) {
  if (!pairing || Date.now() > pairing.expires) return (pairing = null, false);
  const a = Buffer.from(String(code)), b = Buffer.from(pairing.code);
  if (a.length === b.length && timingSafeEqual(a, b)) return (pairing = null, true);
  if (++pairing.misses >= 5) pairing = null;
  return false;
}

// Disconnect: a new key, so every paired phone has to pair again.
function disconnectAll() {
  TOKEN = writeToken();
  pairing = null;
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
// A turn that was running when the host last exited can never finish now.
db.run(`UPDATE messages SET status='stopped', note=NULL WHERE status='working'`);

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
  if (turn) turn.id = addMessage("sky", "", { status: "working" }).id; // keep following the running task
  broadcast("cleared", { messages: recent() });
}

// ---------- live connections ----------

// Each open page holds one stream, tagged with the id of the phone it runs on.
const encoder = new TextEncoder();
const clients = new Map<ReadableStreamDefaultController<Uint8Array>, string>();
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
    const valid = typeof sub.endpoint === "string" && sub.endpoint.startsWith("https://") && sub.endpoint.length < 1000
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
  stopped: boolean;
  timer?: ReturnType<typeof setTimeout>;
  wait?: number; // how long that timer was set for
};
let turn: Turn | null = null;
const marked = (title: string) => title.startsWith(REPLY) || title.startsWith(ASK);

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

  if (event.task?.id > turn.afterTask && event.task.title) turn.title = event.task.title;
  // A marked title is the final answer; until then a title is just a progress line.
  const note = turn.title && !marked(turn.title) ? turn.title : null;
  if (note !== getMessage(turn.id)?.note) updateMessage(turn.id, { note });

  if (event.state !== "idle") {
    turn.busy = true;
    clearTimeout(turn.timer);
    turn.timer = undefined;
  } else if (turn.busy || Date.now() - turn.startedAt > 10_000) {
    // The answer reaches the title as the task closes, sometimes a moment after
    // Skydive goes idle. Finish as soon as it is there; without one, wait a little.
    const wait = marked(turn.title) ? 250 : 1500;
    if (!turn.timer || wait < turn.wait!) {
      clearTimeout(turn.timer);
      Object.assign(turn, { wait, timer: setTimeout(finishTurn, wait) });
    }
  }
}

async function finishTurn() {
  const done = turn;
  if (!done) return;
  turn = null;
  // Read the store once more: the watcher only ever shows the newest task, and a turn
  // that was steered mid-way spans several.
  const tasks: any[] = (await skyctl(["tasks", "--after", String(done.afterTask), "--limit", "20"])).tasks ?? [];
  const titles = tasks.map((t) => String(t.title ?? "")).filter(Boolean); // newest first
  const title = titles.find(marked) ?? titles[0] ?? done.title;
  const failed = tasks[0]?.reason === "failed" || tasks[0]?.state === "failed";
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
  const text = title.startsWith(REPLY) ? title.slice(REPLY.length).trim() : title;
  updateMessage(done.id, { shot, text, status: done.stopped ? "stopped" : failed ? "failed" : "done", note: null });
  // Stopping was the user's own doing; everything else is news.
  if (!done.stopped) {
    const asks = text.startsWith(ASK);
    notify(asks ? "Skydive 在等你" : "Skydive", asks ? text.slice(ASK.length).trim() : text || (failed ? "没有完成" : "完成")).catch(() => {});
  }
}

function setOffline(reason: string) {
  if (sky.online || sky.reason !== reason) {
    Object.assign(sky, { online: false, reason, state: "idle", notices: [], prompts: [] });
    broadcast("sky", sky);
  }
  if (turn) {
    clearTimeout(turn.timer);
    updateMessage(turn.id, { status: "failed", note: null, text: explain(reason) });
    turn = null;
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

function explain(error: string, detail?: any): string {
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
function send(raw: string, mode: SendMode = "new") {
  return exclusive(async () => {
    const text = raw.replace(/\s*\n+\s*/g, " ").trim();
    if (!text) return { ok: false, error: "bad_text" };
    if (mode === "new") addMessage("me", text);
    const blocked = settings.paused ? "paused" : !sky.online ? (sky.reason ?? "skydive_not_running") : null;
    const hint = settings.hint ? settings.hintText || DEFAULT_HINT : "";
    const typed = hint ? `${text} ${hint}` : text;
    const result = blocked ? { ok: false, error: blocked } : await skyctl(mode === "replace" ? ["send", typed, "--replace"] : ["send", typed]);
    if (!result.ok) {
      const offer = result.error === "draft_present" ? { label: "清掉草稿并发送", text, mode: "replace" }
        : result.error === "bad_text" ? null : { label: "重发", text, mode: "retry" };
      addMessage("info", explain(result.error, result), { action: offer && JSON.stringify(offer) });
      return result;
    }
    if (turn) {
      // A message sent mid-task steers the same task: keep filling the same reply.
      clearTimeout(turn.timer);
      Object.assign(turn, { timer: undefined, busy: false, startedAt: Date.now() });
    } else {
      const reply = addMessage("sky", "", { status: "working" });
      turn = { id: reply.id, afterTask: result.after_task ?? 0, title: "", busy: false, startedAt: Date.now(), stopped: false };
    }
    return { ok: true };
  });
}

// Stopping works even while paused: it only ever makes the Mac do less.
function stop() {
  return exclusive(async () => {
    const result = await skyctl(["stop"]);
    if (result.ok && turn) turn.stopped = true;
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
  async fetch(req, server) {
    const url = new URL(req.url);
    const path = url.pathname;
    const ok = authed(req, url);
    const post = req.method === "POST";

    if (path === "/") {
      const html = asset("index.html")!.raw.toString("utf8")
        .replace(/(href|src)="\/([\w.-]+\.(?:css|js|png))"/g, (_, attr, name) => `${attr}="/${name}?v=${asset(name)?.version}"`)
        .replace("/manifest.webmanifest", ok ? `/manifest.webmanifest?k=${TOKEN}` : "/manifest.webmanifest");
      const headers = new Headers(PAGE_HEADERS);
      if (matches(url.searchParams.get("k"))) headers.set("Set-Cookie", cookieHeader(req, url, TOKEN, 31536000));
      if (!gzipped(req)) return new Response(html, { headers });
      headers.set("Content-Encoding", "gzip");
      return new Response(Bun.gzipSync(html), { headers });
    }
    if (path === "/manifest.webmanifest") {
      // The Home Screen app keeps its own cookie jar, so its start URL carries the key.
      const manifest = JSON.parse(readFileSync(join(WEB, "manifest.webmanifest"), "utf8"));
      if (ok) manifest.start_url = `/?k=${TOKEN}`;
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
      const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
      if (origin && new URL(origin).host !== host) return json({ error: "cross_origin" }, 403);
    }
    const body = post ? await req.json().catch(() => ({})) : {};

    // The one thing an unpaired phone may do: trade a pairing code for the key.
    if (post && path === "/api/pair") {
      if (!redeem(body.code)) return json({ ok: false, error: "bad_code" }, 403);
      return json({ ok: true, key: TOKEN }, 200, { "Set-Cookie": cookieHeader(req, url, TOKEN, 31536000) });
    }
    if (!ok) return json({ error: "unpaired" }, 401);

    if (path === "/api/events") {
      server.timeout(req, 0);
      let self: ReadableStreamDefaultController<Uint8Array>;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            self = controller;
            clients.set(controller, url.searchParams.get("d") ?? "");
            controller.enqueue(frame("hello", { sky, settings: publicSettings(), messages: recent() }));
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
      return new Response(file, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" } });
    }
    if (path === "/api/messages") {
      return json({ messages: recent(Number(url.searchParams.get("before")) || undefined, 40) });
    }
    if (path === "/api/status") {
      const count = (db.query("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n;
      return json({ url: base, sky, settings: publicSettings(), phones: clients.size, notified: Object.keys(subscriptions).length, messages: count, working: !!turn });
    }
    if (path === "/api/push-key") return json({ key: (await vapidKeys()).publicKey });
    if (post) {
      if (path === "/api/send") {
        if (typeof body.text !== "string" || body.text.length > 1500) return json({ ok: false, error: "bad_text" }, 400);
        return json(await send(body.text, ["retry", "replace"].includes(body.mode) ? body.mode : "new"));
      }
      if (path === "/api/push") return json({ ok: subscribe(body.device, body.subscription) });
      if (path === "/api/stop") return json(await stop());
      if (path === "/api/press") return json(await exclusive(() => skyctl(["press", String(body.name)])));
      if (path === "/api/settings") return json({ ok: true, settings: await changeSettings(body) });
      if (path === "/api/clear") return (clearHistory(), json({ ok: true }));
      if (path === "/api/pair-code") return json({ ok: true, code: newPairingCode(), url: `${base}/?k=${TOKEN}` });
      if (path === "/api/disconnect") {
        disconnectAll();
        return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(req, url, "", 0) });
      }
    }
    return json({ error: "not_found" }, 404);
  },
});

// ---------- startup ----------

// Wi-Fi and Ethernet are en*; anything else (a VPN, a proxy's tunnel) is a last resort.
function lanAddress() {
  const found = Object.entries(networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).filter((net) => net.family === "IPv4" && !net.internal).map((net) => ({ name, address: net.address })))
    .sort((a, b) => Number(b.name.startsWith("en")) - Number(a.name.startsWith("en")));
  return found[0]?.address ?? "127.0.0.1";
}
const base = option("--public-url")?.replace(/\/$/, "") ?? `http://${HOST === "0.0.0.0" ? lanAddress() : HOST}:${server.port}`;
console.log(`Phone2Skydive  ${base}`);
console.log("配对          ./p2s pair");
if (HOST === "127.0.0.1" && !option("--public-url")) console.log("当前只有这台 Mac 自己能访问；加 --lan 让同一 Wi-Fi 下的手机连进来。");

if (flag("--pair") && existsSync(SKYCTL)) {
  const png = join(DATA, "pair.png");
  if ((await skyctl(["qr", `${base}/?k=${TOKEN}`, png])).ok) Bun.spawn(["open", png]);
  console.log(`配对码        ${newPairingCode()}（5 分钟内有效）`);
}
keepAwake();
watch();
