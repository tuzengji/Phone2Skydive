// Static demonstration. No connection to the Mac host or any user files.
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const zh = params.get("lang") === "zh";
const tr = (en, cn) => zh ? cn : en;
if (zh) {
  document.documentElement.lang = "zh-CN";
  document.querySelectorAll("[data-cn]").forEach(el => el.innerText = el.dataset.cn);
  $("guide").href = "https://github.com/tuzengji/Phone2Skydive/blob/main/README.zh-CN.md";
  $("lang").textContent = "EN";
  $("lang").lang = "en";
  document.title = "Phone2Skydive · 在 iPhone 上给 Mac 发消息";
}
$("lang").onclick = () => {
  location.assign(location.pathname + (zh ? "" : "?lang=zh") + location.hash);
};

const scenes = [
  { app:"Finder", name: tr("Desktop","桌面"), request:tr("Tidy my desktop by file type.","按文件类型整理桌面。"),
    ask:tr("I found 8 files. Leave the two PDFs here?","共 8 个文件。两份 PDF 留在桌面吗？"),
    answer:tr("Yes, keep both PDFs.","对，保留两份 PDF。"),
    done:tr("Done. Six files in two folders. Both PDFs are here.","已归入两个文件夹，两份 PDF 留在桌面。") },
  { app:"Keynote", name:tr("Quarterly report","季度报告"), request:tr("Make this chart easier to compare.","让这张图更方便对比。"),
    ask:tr("A bar chart would work. Keep the blue palette?","可以换成柱状图，保留蓝色吗？"),
    answer:tr("Yes. Add labels too.","保留，再加上数据标签。"),
    done:tr("Added labels and switched to blue bars.","已换成蓝色柱状图并添加数据标签。") },
  { app:"Finder", name:tr("Documents","文稿"), request:tr("Find the studio proposal PDF.","找一下工作室方案的 PDF。"),
    ask:tr("I found two versions. Open the newer one?","找到两个版本。打开较新的吗？"),
    answer:tr("Open the December one.","打开 12 月的。"),
    done:tr("December’s proposal is open on the Mac.","已在 Mac 上打开 12 月的方案。") }
];
const tabs = [...document.querySelectorAll(".selections button")];
let selected = 0, step = 2, timer;
function drawDesktop(finished) {
  const scene = scenes[selected];
  $("app-name").textContent = scene.app;
  $("window-name").textContent = scene.name;
  const area = $("workspace");
  area.className = finished ? "finished" : "";
  if (selected === 1) {
    if (!finished) {
      area.innerHTML = `<div class="slide"><b>${tr("Monthly visits","月访问量")}</b><div class="pie"></div></div>`;
      return;
    }
    area.innerHTML = `<div class="slide"><b>${tr("Monthly visits","月访问量")}</b><div class="chart">${[31,47,66,88].map((n,i) =>
      `<div style="--h:${n}%"><span>${n}k</span><em>${["Sep","Oct","Nov","Dec"][i]}</em></div>`).join("")}</div></div>`;
    return;
  }
  if (selected === 2 && finished) {
    area.innerHTML = `<div class="document"><small>Studio &nbsp; / &nbsp; December</small><strong>${tr("A space for ideas","创意空间")}</strong></div>`;
    return;
  }
  const list = selected === 2 ? ["Notes.txt","Nov.pdf","Dec.pdf","Plan.png"]
    : finished ? ["Images","Notes","Draft.pdf","Guide.pdf"]
    : ["Lake.png","List.txt","Draft.pdf","Hike.png","Guide.pdf","To-do.txt","Peak.png","Notes.txt"];
  area.innerHTML = list.map(file => {
    const kind = file.split(".")[1] || "folder";
    return `<div class="file${selected === 2 && kind === "pdf" && step > 0 ? " highlighted" : ""}"><div class="${kind}">${kind === "pdf" ? "PDF" : ""}</div>${file}</div>`;
  }).join("");
}
function render() {
  const s = scenes[selected];
  const chat = $("chat");
  chat.replaceChildren();
  tabs.forEach((b,i)=>b.setAttribute("aria-pressed",String(i===selected)));
  const messages = [s.request, s.ask, s.answer, s.done];
  if (step < 3) {
    const history = [
      [tr("What’s on my desktop?", "桌面上有什么？"), tr("3 images, 3 notes and 2 PDFs.", "3 张图、3 份笔记、2 份 PDF。")],
      [tr("Open the quarterly report.", "打开季度报告。"), tr("It’s open in Keynote.", "已在 Keynote 打开。")],
      [tr("Open Documents.", "打开文稿。"), tr("Your Documents folder is open.", "已打开文稿文件夹。")]
    ][selected];
    history.forEach((line,i) => {
      const el = document.createElement("div");
      el.className = i ? "reply" : "request";
      el.textContent = line;
      chat.append(el);
    });
  }
  messages.slice(0,step).forEach((text,i) => {
    const el = document.createElement("div");
    el.className = i % 2 ? "reply" : "request";
    el.textContent = text;
    chat.append(el);
  });
  if (step === 0 || step === 2) {
    const draft = document.createElement("div");
    draft.className = "draft";
    draft.textContent = messages[step];
    chat.append(draft);
  }
  const working = step === 1 || step === 3;
  if (working) {
    const status = document.createElement("strong");
    status.textContent = tr("Working…","执行中…");
    chat.append(status);
  }
  chat.scrollTop = chat.scrollHeight;
  const button = $("send");
  const label = working ? tr("Stop","停止") : step === 0 ? tr("Send request","发送指令") : step === 2 ? tr("Send reply","发送回复") : tr("Replay","重播");
  button.querySelector("span").textContent = step === 4 ? tr("Replay demo", "再次体验") : label;
  button.querySelector("i").textContent = working ? "■" : step === 4 ? "↻" : "↑";
  button.setAttribute("aria-label", label);
  button.classList.toggle("next", step===0 || step===2);
  drawDesktop(step === 4);
}
function setScene(i) {
  clearTimeout(timer);
  selected = i;
  step = 0;
  render();
}
tabs.forEach((b,i) => b.onclick = () => setScene(i));
$("send").onclick = () => {
  clearTimeout(timer);
  if (step === 4) return setScene(selected);
  if (step % 2) { step--; render(); return; }
  step++;
  render();
  timer = setTimeout(() => { step++; render(); }, 1250);
};
render();
