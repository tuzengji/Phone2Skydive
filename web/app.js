const $ = (id) => document.getElementById(id);
const thread = $("thread"), input = $("input"), action = $("action"), latest = $("latest");
const statusLine = $("status"), notice = $("notice"), prompts = $("prompts"), empty = $("empty");

const PAGE = 60; // messages the host sends when the stream opens
const GAP = 30 * 60; // seconds of silence before the next message is given a time
const nodes = new Map(); // message id -> element
const messages = new Map();
const unsent = []; // bubbles drawn before the host has echoed them
let sky = { online: false, reason: "starting", state: "idle", notices: [], prompts: [] };
let settings = { view: false, hint: true, awake: true, paused: false, screen: true };
let link = "relay"; // how this phone reaches the Mac: "lan" is the same Wi-Fi, directly
let connected = false;
let greeted = false; // the host has answered at least once since the page opened
let older = false; // the host holds messages older than the ones shown

// Tells the host which phone a stream belongs to, so it can notify the ones not looking.
const device = localStorage.getItem("device") ?? Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
localStorage.setItem("device", device);

// ---------- pairing ----------

// The Home Screen app always opens at the address it was installed from, key included,
// even after that key has been replaced. So the key that counts is the one stored
// here, and the one in the address is only trusted once the host accepts it.
const urlKey = new URLSearchParams(location.search).get("k");
// A scanned QR code leaves its ticket in the address. It is spent; drop it.
if (!urlKey && location.search) history.replaceState(null, "", "/");
const probe = (headers) => fetch("/api/messages?before=1", headers && { headers, credentials: "omit" }).catch(() => null);
async function remember() {
  if (!urlKey || urlKey === localStorage.getItem("key")) return;
  // Sent without the cookie, so the answer speaks for this key alone.
  if ((await probe({ Authorization: `Bearer ${urlKey}` }))?.ok) localStorage.setItem("key", urlKey);
}

function unpaired() {
  const saved = localStorage.getItem("key");
  if (saved && saved !== urlKey) return location.replace(`/?k=${encodeURIComponent(saved)}`);
  localStorage.removeItem("key");
  localStorage.removeItem("thread");
  source?.close();
  source = null;
  for (const id of ["thread", "empty", "gear", "sheet", "latest"]) $(id).hidden = true;
  document.querySelector("footer").hidden = true;
  $("pair").hidden = false;
  statusLine.dataset.tone = "off";
  statusLine.textContent = "未配对";
  subscription().then((sub) => sub?.unsubscribe()).catch(() => {});
}

$("pair-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const result = await post("/api/pair", { code: $("pair-code").value.trim() });
  if (result.ok) {
    localStorage.setItem("key", result.key);
    return location.replace(`/?k=${encodeURIComponent(result.key)}`);
  }
  $("pair-error").hidden = false;
  $("pair-code").select();
});

// ---------- connection ----------

// iOS drops the stream whenever the app leaves the screen, and a tunnel can stall
// without closing. The host pings every 15 s; silence for 40 s means start over.
let source, lastHeard = 0, lastProbe = 0;
function connect() {
  source?.close();
  lastHeard = Date.now();
  source = new EventSource(`/api/events?d=${device}`);
  const on = (event, handle) => source.addEventListener(event, (e) => {
    lastHeard = Date.now();
    connected = true;
    handle(JSON.parse(e.data));
    renderSky();
  });
  on("hello", (data) => {
    link = data.link ?? link;
    sky = data.sky;
    settings = data.settings;
    sync(data.messages);
  });
  on("sky", (data) => { sky = data; });
  on("settings", (data) => { settings = data; });
  on("message", upsert);
  on("cleared", (data) => reset(data.messages));
  on("ping", () => {});
  source.onerror = async () => {
    connected = false;
    renderSky();
    // Refused rather than unreachable? Then this phone is no longer paired.
    if (Date.now() - lastProbe < 5000) return;
    lastProbe = Date.now();
    if ((await probe())?.status === 401) unpaired();
  };
}
function revive() {
  if (document.hidden || !source) return;
  if (source.readyState === EventSource.CLOSED || Date.now() - lastHeard > 40_000) connect();
}
setInterval(revive, 5000);
// Closing the stream on the way out tells the host at once that nobody is looking,
// which is its cue to send a notification instead.
document.addEventListener("visibilitychange", () => (document.hidden ? source?.close() : revive()));
window.addEventListener("online", () => source && connect());
window.addEventListener("pageshow", revive);

// ---------- status ----------

const NOTICES = { "Slow connection": "Mac 的网络慢", "Skydive is unavailable": "Skydive 暂时不可用" };
const PROMPTS = { Continue: "继续", Retry: "重试" };
const ASK = "请求：";
const working = () => [...messages.values()].some((m) => m.status === "working");
const busy = () => connected && sky.online && (sky.state !== "idle" || working());

function renderSky() {
  if (!source) return; // unpaired: the pairing screen owns the page
  let tone = "off", label = greeted ? "未连接" : "连接中";
  if (connected) {
    if (!sky.online) label = sky.reason === "skydive_not_running" ? "Skydive 未打开" : sky.reason === "starting" ? "连接中" : "Mac 端异常";
    else if (sky.locked) label = "Mac 已锁屏";
    else if (busy()) [tone, label] = ["busy", "执行中"];
    else if (settings.paused) label = "已暂停";
    else [tone, label] = ["idle", "空闲"];
  }
  statusLine.dataset.tone = tone;
  statusLine.textContent = label;

  const lines = sky.notices.map((n) => NOTICES[n] ?? n);
  if (voiceNote) lines.push(voiceNote);
  if (!connected && greeted) lines.push(link === "lan" ? "连接断开：手机要和 Mac 连着同一个 Wi-Fi" : "连接断开，正在重连");
  if (settings.paused) lines.push("远程操控已暂停，在设置里恢复");
  if (settings.view && !settings.screen) lines.push("Mac 上还没给 Phone2Skydive 开“屏幕录制”权限，截图发不过来");
  if (sky.voice === "listening") lines.push("Mac 上的麦克风正在听，会持续消耗额度");
  notice.hidden = !lines.length;
  notice.textContent = lines.join("；");

  prompts.hidden = !sky.prompts.length;
  if (prompts.dataset.shown !== sky.prompts.join()) {
    prompts.dataset.shown = sky.prompts.join();
    prompts.replaceChildren(...sky.prompts.map((name) => {
      const button = el("button", "", PROMPTS[name] ?? name);
      button.type = "button";
      button.onclick = () => post("/api/press", { name });
      return button;
    }));
  }

  for (const box of document.querySelectorAll("[data-setting]")) box.checked = !!settings[box.dataset.setting];
  $("sheet-foot").textContent = `${connected ? "已连接" : "未连接"} ${location.host}${link === "lan" ? "，同一 Wi-Fi 直连" : ""}`;
  renderAction();
}

// One button: it sends when there is something to send, and stops a running task otherwise.
function renderAction() {
  const hasText = !!input.value.trim();
  const mode = !hasText && busy() ? "stop" : "send";
  action.dataset.mode = mode;
  action.setAttribute("aria-label", mode === "stop" ? "停止" : "发送");
  action.disabled = mode === "send" && !hasText;
}

// ---------- thread ----------

const fromEnd = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight;
function scrollToEnd(force) { if (force || fromEnd() < 140) requestAnimationFrame(() => { thread.scrollTop = thread.scrollHeight; }); }
function layout() {
  thread.hidden = !thread.childElementCount;
  empty.hidden = !thread.hidden;
}

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const cloud = (roam) => `<svg viewBox="0 0 200 200" aria-hidden="true"><use href="#cloud"/><use ${roam ? 'class="roam" ' : ""}href="#pointer"/></svg>`;

function clock(ts) {
  const date = new Date(ts * 1000), now = new Date();
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(now) - midnight(date)) / 864e5);
  return days === 0 ? time : days === 1 ? `昨天 ${time}` : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

let lastTs = 0;
function append(node, ts) {
  if (ts - lastTs > GAP) thread.append(el("time", greeted ? "stamp fresh" : "stamp", clock(ts)));
  lastTs = ts;
  thread.append(node);
}
function make(message) {
  const node = document.createElement(message.role === "me" ? "p" : "div");
  node.className = { me: "mine", info: "info", sky: "turn" }[message.role];
  if (greeted) node.classList.add("fresh");
  node.dataset.ts = message.ts;
  return node;
}

function upsert(message) {
  const stick = fromEnd() < 140 || message.role === "me";
  messages.set(message.id, message);
  let node = nodes.get(message.id);
  if (!node) {
    // Your own message is usually on screen already, waiting for this echo.
    const waiting = message.role === "me" ? unsent.findIndex((item) => item.text === message.text) : -1;
    node = waiting >= 0 ? unsent.splice(waiting, 1)[0].node : make(message);
    node.dataset.ts = message.ts;
    nodes.set(message.id, node);
    if (!node.isConnected) append(node, message.ts);
  }
  paint(node, message);
  layout();
  stash();
  if (stick) scrollToEnd(true);
}

function reset(list) {
  nodes.clear();
  messages.clear();
  lastTs = 0;
  thread.replaceChildren();
  older = list.length >= PAGE;
  for (const message of list) upsert(message);
  layout();
  stash();
  scrollToEnd(true);
}

// The stream reopens every time the app returns to the screen. Keep what is already
// drawn, and where the reader was, unless the history was cleared in the meantime.
function sync(list) {
  const ids = new Set(list.map((m) => m.id)), first = list[0]?.id ?? Infinity, whole = list.length < PAGE;
  const cleared = [...nodes.keys()].some((id) => !ids.has(id) && (whole || id >= first));
  if (!greeted || cleared) reset(list);
  else for (const message of list) upsert(message);
  if (!greeted) remembered().then(showNotify);
  greeted = true;
}

let loading = false;
async function loadOlder() {
  if (!older || loading || !nodes.size) return;
  loading = true;
  const response = await fetch(`/api/messages?before=${Math.min(...nodes.keys())}`).catch(() => null);
  if (!response?.ok) return void (loading = false);
  const list = (await response.json()).messages.filter((m) => !nodes.has(m.id));
  older = list.length > 0;
  const page = document.createDocumentFragment();
  let previous = 0;
  for (const message of list) {
    messages.set(message.id, message);
    const node = make(message);
    node.classList.remove("fresh");
    nodes.set(message.id, node);
    paint(node, message);
    if (message.ts - previous > GAP) page.append(el("time", "stamp", clock(message.ts)));
    previous = message.ts;
    page.append(node);
  }
  // What used to be the first message no longer needs its time if this page runs up to it.
  const stamp = thread.firstElementChild;
  if (list.length && stamp?.classList.contains("stamp") && Number(stamp.nextElementSibling?.dataset.ts) - previous <= GAP) stamp.remove();
  const height = thread.scrollHeight;
  thread.prepend(page);
  thread.scrollTop += thread.scrollHeight - height;
  loading = false;
}
thread.addEventListener("scroll", () => {
  latest.hidden = fromEnd() < 600;
  if (thread.scrollTop < 240) loadOlder();
}, { passive: true });
latest.addEventListener("click", () => thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" }));

function paint(node, message) {
  if (message.role === "me") return void (node.textContent = message.text);
  if (message.role === "info") {
    node.textContent = message.text;
    const offer = message.action && JSON.parse(message.action);
    if (offer?.text) {
      const button = el("button", "", offer.label);
      button.type = "button";
      button.onclick = () => { button.remove(); post("/api/send", { text: offer.text, mode: offer.mode }); };
      node.append(button);
    }
    return;
  }
  const before = node.dataset.status;
  node.dataset.status = message.status;
  if (message.status === "working") {
    // Keep the same row across updates so the pointer's motion is not restarted.
    let live = node.querySelector(".live");
    if (!live) {
      live = el("div", "live");
      live.innerHTML = `${cloud(true)}<span class="live-text"></span><span class="live-clock" data-since="${Number(message.ts)}"></span>`;
      node.replaceChildren(live);
      tick();
    }
    live.querySelector(".live-text").textContent = message.note || "正在执行";
    return;
  }
  const lines = message.text.split("\n").map((line) => line.trim()).filter(Boolean);
  const fallback = { done: "完成", stopped: "已停止", failed: "没有完成" }[message.status];
  const quiet = message.status === "failed" || (!lines.length && message.status === "stopped");
  const parts = (lines.length ? lines : [fallback]).map((line) => {
    if (!line.startsWith(ASK)) return el("p", quiet ? "ghost" : "note", line);
    const ask = el("p", "note ask");
    ask.innerHTML = cloud(false);
    ask.append(el("span", "", line.slice(ASK.length).trim()));
    return ask;
  });
  if (!quiet) {
    const tip = el("span", "");
    tip.innerHTML = '<svg class="tip" aria-hidden="true"><use href="#tip"/></svg>';
    parts.unshift(tip.firstChild);
  }
  if (message.status === "stopped" && lines.length) parts.push(el("p", "ghost", "已停止"));
  if (message.shot) {
    const screen = el("button", "screen");
    screen.type = "button";
    screen.setAttribute("aria-label", "放大 Mac 屏幕截图");
    const img = new Image();
    img.alt = "";
    img.loading = "lazy";
    img.src = `/shots/${message.shot}`;
    img.onload = () => scrollToEnd();
    screen.append(img);
    screen.onclick = () => openViewer(img.src);
    parts.push(screen);
  }
  node.replaceChildren(...parts);
  node.classList.toggle("landed", greeted && before !== message.status);
}

function tick() {
  for (const item of document.querySelectorAll(".live-clock")) {
    const seconds = Math.max(0, Math.round(Date.now() / 1000 - Number(item.dataset.since)));
    item.textContent = seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  }
}
setInterval(tick, 1000);

// The last messages are kept on the phone, so the thread is there the instant the app
// opens, before the Mac has answered.
let stashing;
function stash() {
  clearTimeout(stashing);
  stashing = setTimeout(() => {
    const recent = [...messages.values()].sort((a, b) => a.id - b.id).slice(-40);
    try { localStorage.setItem("thread", JSON.stringify(recent)); } catch {}
  }, 300);
}

// ---------- composer ----------

async function post(path, body) {
  try {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return await response.json();
  } catch {
    return { ok: false, error: "network" };
  }
}

function resize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
  renderAction();
}
input.addEventListener("input", (e) => {
  if (e.isTrusted) hush(); // typing takes over from dictation
  resize();
});
input.addEventListener("keydown", (e) => {
  // A hardware keyboard sends on Return; the on-screen one has the send key.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); }
});

$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  hush();
  const text = input.value.replace(/\s*\n+\s*/g, " ").trim(); // one line, as the host will store it
  if (!text) return void (busy() && post("/api/stop"));
  input.value = "";
  resize();
  // Draw the bubble now; the host's echo, a moment later, takes it over. It stays dim
  // until the Mac has typed it into Skydive, or said why it could not.
  const item = { text, node: el("p", "mine pending fresh", text) };
  unsent.push(item);
  append(item.node, Date.now() / 1000);
  layout();
  scrollToEnd(true);
  const result = await post("/api/send", { text });
  item.node.classList.remove("pending");
  if (result.error === "network") {
    if (!input.value) { input.value = text; resize(); }
    connected = false;
    renderSky();
  } else {
    await new Promise((done) => setTimeout(done, 2000)); // the echo may trail the answer
  }
  if (!unsent.includes(item)) return;
  unsent.splice(unsent.indexOf(item), 1);
  item.node.remove();
  layout();
});

$("starters").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  input.value = e.target.textContent;
  resize();
  input.focus();
});

// ---------- dictation ----------

// Speech becomes text in the input, for you to edit and send yourself; nothing is sent
// on its own. The browser's recogniser does the work: Safari hands the audio to Apple,
// as the keyboard's microphone key does, and none of it passes through the Mac or the
// relay. Where a page may not listen (plain HTTP, some Home Screen apps), the button
// points at that key instead.
const mic = $("mic");
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const KEYBOARD = "点键盘上的麦克风键听写";
const HEARD = {
  "not-allowed": `没有麦克风权限：在 iPhone 设置里允许后再试，或者${KEYBOARD}`,
  "service-not-allowed": `这里不能用语音识别：打开键盘设置里的“启用听写”，或者${KEYBOARD}`,
  "audio-capture": "找不到麦克风",
  "network": `语音识别服务连不上，可以${KEYBOARD}`,
  "language-not-supported": `这种语言识别不了，可以${KEYBOARD}`,
  "no-speech": "没有听到声音",
};
let hearing = null; // the recognition in progress
let voiceNote = "", voiceNoteTimer;
let onDevice = false; // this browser can transcribe the language without sending audio out
try {
  Recognition?.available?.({ langs: [navigator.language], processLocally: true }).then((state) => { onDevice = state === "available"; }, () => {});
} catch {}

function say(note) {
  clearTimeout(voiceNoteTimer);
  voiceNote = note;
  if (note) voiceNoteTimer = setTimeout(() => say(""), 7000);
  renderSky();
}
function micState(state) {
  mic.dataset.state = state;
  mic.setAttribute("aria-pressed", String(state !== "idle"));
  mic.setAttribute("aria-label", state === "idle" ? "语音输入" : "停止语音输入");
  input.placeholder = state === "listening" ? "正在听…" : "操控电脑";
}
// Stop listening and keep the text as it stands; a late result must not overwrite it.
function hush() {
  const session = hearing;
  if (!session) return;
  hearing = null;
  clearTimeout(session.limit);
  micState("idle");
  try { session.abort(); } catch {}
}

// Ask for the last words, and do not wait for them for ever.
function wrapUp(session) {
  try { session.stop(); } catch {}
  setTimeout(() => hearing === session && hush(), 1500);
}

let typing = false; // the input held the caret when the microphone was tapped
function listen() {
  say("");
  if (!Recognition || !window.isSecureContext) {
    input.focus();
    return say(`这里不能用网页语音识别，${KEYBOARD}`);
  }
  // What is heard goes where the caret is, or at the end when the input was not in use.
  const before = input.value.slice(0, typing ? input.selectionStart : input.value.length);
  const after = typing ? input.value.slice(input.selectionEnd) : "";
  const session = new Recognition();
  let problem = "";
  session.lang = navigator.language || "zh-CN";
  session.interimResults = true; // show the words as they come
  session.continuous = false; // one utterance a tap; it ends by itself at a pause
  if (onDevice) session.processLocally = true;
  session.onstart = session.onaudiostart = () => { if (hearing === session) micState("listening"); };
  session.onresult = (e) => {
    if (hearing !== session) return;
    // Every result so far, settled or not: some iPhones never mark one as final.
    const heard = Array.from(e.results, (result) => result[0].transcript).join("").trimStart();
    const gap = /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(heard) ? " " : "";
    input.value = before + gap + heard + after;
    if (document.activeElement === input) input.setSelectionRange(input.value.length - after.length, input.value.length - after.length);
    resize();
  };
  session.onerror = (e) => { problem = e.error; };
  session.onend = () => {
    if (hearing !== session) return;
    hearing = null;
    clearTimeout(session.limit);
    micState("idle");
    if (problem && problem !== "aborted") say(HEARD[problem] ?? `语音识别没成功，可以${KEYBOARD}`);
    if (problem === "not-allowed" || problem === "service-not-allowed") input.focus();
  };
  hearing = session;
  micState("starting");
  session.limit = setTimeout(() => wrapUp(session), 60_000); // never leave the microphone open
  try { session.start(); } catch { hearing = null; micState("idle"); say(`语音识别没成功，可以${KEYBOARD}`); }
}
// A second tap ends the utterance and keeps what was heard; before any sound has
// been taken (a permission prompt, a recogniser that never answers) it simply cancels.
mic.addEventListener("click", () => (!hearing ? listen() : mic.dataset.state === "listening" ? wrapUp(hearing) : hush()));
mic.addEventListener("pointerdown", () => { typing = document.activeElement === input; });
mic.addEventListener("mousedown", (e) => e.preventDefault()); // a mouse click must not take the caret out of the input
document.addEventListener("visibilitychange", () => document.hidden && hush());

// ---------- settings ----------

const sheet = $("sheet");
const closeSheet = () => { sheet.hidden = true; disarm(); };
$("gear").addEventListener("click", () => { sheet.hidden = false; });
$("sheet-close").addEventListener("click", closeSheet);
$("sheet-shade").addEventListener("click", closeSheet);

sheet.addEventListener("change", async (e) => {
  const name = e.target.dataset.setting;
  if (!name) return;
  settings[name] = e.target.checked;
  const result = await post("/api/settings", { [name]: e.target.checked });
  if (result.ok) settings = result.settings;
  else settings[name] = !e.target.checked; // not saved: put the switch back
  renderSky();
});

// Clearing and disconnecting cannot be undone, so each takes a second tap.
let armed = null, armTimer;
function disarm() {
  clearTimeout(armTimer);
  if (armed) { armed.textContent = armed.dataset.label; delete armed.dataset.armed; }
  armed = null;
}
function confirmed(button) {
  if (armed === button) return (disarm(), true);
  disarm();
  armed = button;
  button.dataset.armed = "";
  button.textContent = button.dataset.confirm;
  armTimer = setTimeout(disarm, 4000);
  return false;
}
$("clear").addEventListener("click", async (e) => {
  if (!confirmed(e.currentTarget)) return;
  await post("/api/clear");
  closeSheet();
});
$("disconnect").addEventListener("click", async (e) => {
  if (!confirmed(e.currentTarget)) return;
  await post("/api/disconnect");
  localStorage.removeItem("key");
  unpaired();
});

// ---------- notifications ----------

// Belongs to this phone, not to the Mac: each phone decides for itself. iOS offers it
// only to an app on the Home Screen, and only over HTTPS.
const notifyBox = $("notify");
const canNotify = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
// No worker is registered until notifications are first switched on.
const subscription = async () => (canNotify && (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) || null;
const remembered = async () => {
  const sub = await subscription().catch(() => null);
  if (sub) post("/api/push", { device, subscription: sub.toJSON() }); // the Mac may have forgotten it
  return !!sub;
};
function showNotify(on) {
  $("notify-row").hidden = !canNotify;
  notifyBox.checked = on;
}
notifyBox.addEventListener("change", async () => {
  try {
    if (!notifyBox.checked) {
      await (await subscription())?.unsubscribe();
      return void post("/api/push", { device, subscription: null });
    }
    // Asked first, before anything else is awaited: iOS only allows it straight from a tap.
    if ((await Notification.requestPermission()) !== "granted") throw new Error("denied");
    await navigator.serviceWorker.register("/sw.js");
    const { key } = await (await fetch("/api/push-key")).json();
    const serverKey = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const sub = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
    if (!(await post("/api/push", { device, subscription: sub.toJSON() })).ok) throw new Error("refused");
  } catch {
    notifyBox.checked = false;
    $("sheet-foot").textContent = Notification.permission === "denied" ? "通知被系统关掉了，到 iPhone 的“设置 › 通知”里打开" : "通知没能打开";
  }
});

// ---------- screenshot viewer ----------

const viewer = $("viewer"), viewerImg = $("viewer-img");
function openViewer(src) {
  viewerImg.src = src;
  viewer.classList.remove("zoomed");
  viewer.hidden = false;
}
viewerImg.addEventListener("click", (e) => {
  const scroll = $("viewer-scroll");
  const [fx, fy] = [e.offsetX / viewerImg.clientWidth, e.offsetY / viewerImg.clientHeight];
  // Zoom toward the spot that was tapped.
  if (viewer.classList.toggle("zoomed")) scroll.scrollTo(fx * viewerImg.clientWidth - scroll.clientWidth / 2, fy * viewerImg.clientHeight - scroll.clientHeight / 2);
});
$("viewer-close").addEventListener("click", () => { viewer.hidden = true; viewerImg.removeAttribute("src"); });

// ---------- iOS keyboard ----------

// The keyboard covers the page instead of resizing it; track the part still visible.
const viewport = window.visualViewport;
if (viewport) {
  const fit = () => {
    document.documentElement.style.setProperty("--app-h", `${viewport.height}px`);
    window.scrollTo(0, 0);
    scrollToEnd();
  };
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
}

// ---------- start ----------

try { for (const message of JSON.parse(localStorage.getItem("thread") ?? "[]")) upsert(message); } catch {}
layout();
if (!urlKey && !localStorage.getItem("key")) empty.hidden = true; // probably unpaired: let the host say so first
scrollToEnd(true);
connect();
renderSky();
remember();
