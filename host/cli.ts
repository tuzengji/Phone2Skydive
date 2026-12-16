#!/usr/bin/env bun
// ./p2s: everyday controls and settings on the Mac side. It talks to the running host
// so paired phones see changes at once, and edits the files directly when the host is
// not running.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DATA = process.env.P2S_DATA ?? join(homedir(), "Library/Application Support/Phone2Skydive");
const PORT = Number(process.env.P2S_PORT ?? 8765);
const SKYCTL = process.env.P2S_SKYCTL ?? join(ROOT, "bin/skyctl");
const tokenFile = join(DATA, "token"), configFile = join(DATA, "config.json");
const [command = "status", ...rest] = process.argv.slice(2);

async function api(path: string, body?: unknown): Promise<any> {
  const token = existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : "";
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return await response.json();
  } catch {
    return null; // the host is not running
  }
}
async function change(patch: Record<string, unknown>) {
  const result = await api("/api/settings", patch);
  if (result?.ok) return result.settings;
  const saved = existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : {};
  writeFileSync(configFile, JSON.stringify({ ...saved, ...patch }, null, 2), { mode: 0o600 });
  console.log("服务没有运行，已写入配置，下次启动生效。");
  return { ...saved, ...patch };
}
const script = (name: string, ...args: string[]) => process.exit(Bun.spawnSync([join(ROOT, "scripts", name), ...args], { stdout: "inherit", stderr: "inherit" }).exitCode ?? 1);
const agent = (...args: string[]) => Bun.spawnSync([join(ROOT, "scripts/agent.sh"), ...args], { stdout: "inherit", stderr: "inherit" });
const onOff = (value: boolean) => (value ? "开" : "关");
const INSTALL = `./p2s install --lan                        同一 Wi-Fi 直连，不需要服务器
./p2s install --public-url https://域名    经你自己的服务器中转，任何网络可用`;
const NAMES: Record<string, string> = { view: "view", hint: "hint", awake: "awake", paused: "paused" };
const LINKS: Record<string, string> = { lan: "同一 Wi-Fi 直连", relay: "经服务器中转", local: "仅本机（手机连不上）" };

switch (command) {
  case "status": {
    agent("status");
    const s = await api("/api/status");
    if (!s) { console.log("服务没有运行。./p2s start 启动。"); break; }
    const state = !s.sky.online ? `不可用（${s.sky.reason}）` : s.sky.locked ? "Mac 已锁屏" : s.working || s.sky.state !== "idle" ? "执行中" : "空闲";
    console.log(`连接方式      ${LINKS[s.link]}`);
    console.log(`地址          ${s.url}`);
    for (const url of s.also) console.log(`备用地址      ${url}`);
    console.log(`Skydive       ${state}`);
    console.log(`在线手机      ${s.phones}`);
    console.log(`接收通知      ${s.notified} 台`);
    console.log(`聊天记录      ${s.messages} 条`);
    console.log(`回传截图      ${onOff(s.settings.view)}${s.settings.view && !s.settings.screen ? "（缺“屏幕录制”权限）" : ""}`);
    console.log(`要求文字答复  ${onOff(s.settings.hint)}${s.settings.hintText ? `（自定义：${s.settings.hintText}）` : ""}`);
    console.log(`保持唤醒      ${onOff(s.settings.awake)}`);
    console.log(`远程操控      ${s.settings.paused ? "已暂停" : "接收中"}`);
    break;
  }
  case "pair": {
    const result = await api("/api/pair-code", {});
    if (!result?.ok) { console.log("服务没有运行。./p2s start 启动后再配对。"); process.exit(1); }
    if (result.link === "local") { console.log("服务只对这台 Mac 开放，手机连不上。先选一种连接方式：\n" + INSTALL); process.exit(1); }
    const png = join(DATA, "pair.png");
    const drawn = existsSync(SKYCTL) && Bun.spawnSync([SKYCTL, "qr", result.url, png]).exitCode === 0;
    if (drawn && process.stdout.isTTY) Bun.spawn(["open", png]);
    console.log("二维码和配对码都在 5 分钟内有效，各能用一次。");
    console.log(drawn ? "新手机：用相机扫弹出的二维码，在 Safari 里“添加到主屏幕”。" : `新手机：在 Safari 里打开 ${result.url} ，再“添加到主屏幕”。`);
    console.log(`已在主屏幕上的手机：输入配对码 ${result.code}。`);
    if (result.link === "lan") {
      console.log("手机要和这台 Mac 连着同一个 Wi-Fi。");
      if (result.also.length) console.log(`扫码后打不开：在 Safari 里输入 ${result.also.join(" 或 ")} ，再输入配对码。`);
    }
    break;
  }
  case "disconnect": {
    if (!(await api("/api/disconnect", {}))?.ok) {
      writeFileSync(tokenFile, randomBytes(24).toString("base64url"), { mode: 0o600 });
    }
    console.log("已断开所有手机。重新连接：./p2s pair");
    break;
  }
  case "pause": await change({ paused: true }); console.log("已暂停：手机发来的指令不会交给 Skydive。./p2s resume 恢复。"); break;
  case "resume": await change({ paused: false }); console.log("已恢复。"); break;
  case "set": {
    const [name, ...value] = rest;
    if (name === "hint-text") {
      const text = value.join(" ");
      await change({ hintText: text === "default" ? "" : text });
      console.log(text === "default" || !text ? "已恢复默认措辞。" : "已更新。");
    } else if (NAMES[name] && ["on", "off"].includes(value[0])) {
      await change({ [NAMES[name]]: value[0] === "on" });
      console.log(`${name} 已${value[0] === "on" ? "打开" : "关闭"}。`);
    } else {
      console.log('用法：./p2s set view|hint|awake on|off\n      ./p2s set hint-text "<附在每条消息后的话>" | default');
      process.exit(1);
    }
    break;
  }
  case "clear":
    console.log((await api("/api/clear", {}))?.ok ? "聊天记录已清空。" : "服务没有运行，没有清空。");
    break;
  case "start": case "stop": case "restart": case "logs": agent(command); break;
  case "install": {
    const lan = rest.includes("--lan"), url = rest[rest.indexOf("--public-url") + 1];
    const relay = rest.includes("--public-url") && /^https:\/\/[^/]+\/?$/.test(url ?? "");
    if (lan === relay) { console.log(`选一种连接方式：\n${INSTALL}`); process.exit(1); }
    script("agent.sh", command, ...rest);
    break;
  }
  case "tunnel": case "uninstall": script("agent.sh", command, ...rest); break;
  case "relay": script("relay.sh", ...rest); break;
  default:
    console.log(`./p2s status                查看服务、Skydive 和当前设置
./p2s pair                  配对手机（二维码 + 6 位配对码）
./p2s disconnect            断开所有手机
./p2s pause | resume        暂停 / 恢复接收手机指令
./p2s set view on|off       任务完成后回传截图
./p2s set hint on|off       要求 Skydive 用文字答复
./p2s set awake on|off      保持 Mac 唤醒
./p2s set hint-text "<话>"  自定义附在消息后的要求；default 恢复
./p2s clear                 清空聊天记录
./p2s start | stop | restart | logs

装成后台服务，登录后自动启动。两种连接方式选一种：
${INSTALL}

./p2s relay DOMAIN SSH_HOST [PORT]         在自己的服务器上配好 HTTPS 入口
./p2s tunnel SSH_HOST [PORT]               保持 Mac 到服务器的隧道
./p2s uninstall                            卸载后台服务`);
}
