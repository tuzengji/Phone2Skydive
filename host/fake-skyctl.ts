#!/usr/bin/env bun
// A stand-in for bin/skyctl, for tests: it speaks the same JSON and plays a Skydive
// that takes each message, works for a moment and titles the task with its answer.
// No real app, no permissions. Point the host at it with P2S_SKYCTL; its state lives
// in the directory named by P2S_FAKE.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = process.env.P2S_FAKE!;
const file = join(DIR, "tasks.json");
type Task = { id: number; text: string; at: number; stopped?: number };
const tasks = (): Task[] => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);
const WORK = Number(process.env.P2S_FAKE_WORK ?? 400); // ms a task takes
const quit = () => existsSync(join(DIR, "quit")); // a test creates this file to make "Skydive" quit

// Skydive is told to answer in the title; this one does, or asks when the message says "问".
const title = (task: Task, now: number) =>
  now - task.at < WORK / 2 ? "" : now - task.at < WORK && !task.stopped ? "正在处理" : task.text.includes("问") ? "请求：需要你确认" : `回复：收到 ${task.text.split(" ")[0]}`;
const state = (task: Task | undefined, now: number) => (task && !task.stopped && now - task.at < WORK ? "working" : "idle");
const row = (task: Task, now: number) => ({ id: task.id, title: process.env.P2S_FAKE_TITLE ?? title(task, now), state: state(task, now) === "working" ? "running" : "done" });
const snapshot = (now = Date.now()) => {
  const last = tasks().at(-1);
  return { state: state(last, now), voice: "off", composer: true, draft: "", texts: [], buttons: [], locked: false, ...(last && { task: row(last, now) }) };
};
const finish = (object: unknown, code = 0) => { console.log(JSON.stringify(object)); process.exit(code); };

const [command, ...args] = process.argv.slice(2);
switch (command) {
  case "status": finish({ ok: true, screen_recording: false, task_store: true, ...snapshot() });
  case "send": {
    const list = tasks();
    appendFileSync(join(DIR, "typed.log"), `${args[0]}\n`);
    writeFileSync(file, JSON.stringify([...list, { id: list.length + 1, text: args[0], at: Date.now() }]));
    finish({ ok: true, text: args[0], after_task: list.length });
  }
  case "stop": {
    const list = tasks(), last = list.at(-1);
    if (state(last, Date.now()) === "idle") finish({ ok: false, error: "nothing_to_stop" }, 2);
    last!.stopped = Date.now();
    writeFileSync(file, JSON.stringify(list));
    finish({ ok: true, via: "button", state: "idle" });
  }
  case "tasks": {
    const after = Number(args[args.indexOf("--after") + 1]) || 0;
    finish({ ok: true, tasks: tasks().filter((task) => task.id > after).reverse().map((task) => row(task, Date.now())) });
  }
  case "press": finish({ ok: true, pressed: args[0] });
  case "qr": writeFileSync(args[1], args[0]); finish({ ok: true, path: args[1] }); // the text itself, so a test can read what was encoded
  case "shot": finish({ ok: false, error: "screen_recording_denied" }, 1);
  case "watch": {
    const parent = process.ppid;
    for (let last = ""; process.ppid === parent; await Bun.sleep(40)) {
      if (quit()) finish({ ok: false, error: "skydive_not_running" }, 1);
      const line = JSON.stringify(snapshot());
      if (line !== last) console.log((last = line));
    }
    break;
  }
  default: finish({ ok: false, error: "unknown_command" }, 1);
}
