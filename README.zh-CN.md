<h1 align="center">
  <img src="docs/zh-CN/hero.svg" width="100%" alt="Phone2Skydive · 用 iPhone 和 Mac 上的 Skydive 聊天">
</h1>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
  &nbsp; / &nbsp;
  <a href="#快速开始">安装</a> · <a href="#配对手机">配对</a> · <a href="#故障排查">排查</a>
</p>

<p align="center">
  <a href="https://phone2skydive.shouyulove.cn/?lang=zh">互动体验</a> ·
  <a href="https://phone2skydive.shouyulove.cn/demo.mp4">29 秒演示</a> ·
  <a href="https://github.com/tuzengji/Phone2Skydive/releases/tag/v0.1.0-beta">下载 Mac 测试版</a>
</p>

用 **Phone2Skydive** 在 iPhone 的 Safari 里给 Skydive 发消息，让它整理 Mac 桌面。你可以看进度、补充要求，也可以随时叫停。默认只传文字，打开截图开关后每次任务结束多传一张图，全程不传视频。

## 快速开始

先确认 ChatGPT 桌面应用里的 [Skydive 可用](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac)。需要支持该功能的账户和 macOS 26 或以上版本。让 Mac 保持唤醒、登录和解锁。网页体验和演示视频均使用模拟任务。

**从早期版本升级时请重新配对。** 旧的共享密钥已无法登录手机端。

### 菜单栏应用

1. [下载 Apple 芯片测试版](https://github.com/tuzengji/Phone2Skydive/releases/tag/v0.1.0-beta)，核对 SHA-256，将应用拖到“应用程序”。安装包已包含 Bun 和 Mac 辅助程序。
2. 连上可信的 Wi-Fi，选择「启动并配对」。直连使用明文 HTTP，能读取流量的人也能看到消息和设备凭证。
3. 授予辅助功能权限，[配对手机](#配对手机)。点菜单栏纸飞机图标可管理设备、暂停指令和开启登录启动。退出应用会停止它启动的服务，已有的命令行服务独立运行。

安装包只有本机临时签名，**未经 Apple 公证**。macOS 可能阻止打开，也可选择下方的源码安装。

### 源码安装

在 Mac 上安装 [Bun](https://bun.sh/) 和 Xcode 命令行工具（`xcode-select --install`）。打开 Skydive，让 Mac 保持唤醒、登录和解锁。

```sh
git clone https://github.com/tuzengji/Phone2Skydive.git
cd Phone2Skydive
```

后台服务从这个目录启动，安装后请保留原路径。以下连接方式**选一种**。

<p align="center">
  <img src="docs/zh-CN/modes.svg" width="100%" alt="直连时 iPhone 通过 Wi-Fi 用 HTTP 访问 Mac。中转时 iPhone 用 HTTPS 访问自有服务器，服务器经 SSH 隧道连接 Mac。">
</p>

| | [同一 Wi-Fi 直连](#同一-wi-fi-直连) | [服务器中转](#服务器中转) |
|---|---|---|
| 网络 | 可信的 Wi-Fi | 互联网 |
| 服务器 | 不需要 | 公网 IP 和域名 |
| 传输 | HTTP 明文 | HTTPS 和 SSH |
| 听写 | 键盘 | 键盘或网页麦克风¹ |
| 通知 | 不支持 | 主屏幕应用¹ |

¹ 详见[语音处理和通知条件](#日常操作)。

### 同一 Wi-Fi 直连

请使用允许设备互访的可信网络。HTTP 明文传输，能抓取这段流量的人可以读到聊天内容和配对密钥。

```sh
./p2s install --lan
```

让 iPhone 连上 Mac 所在的 Wi-Fi，然后[配对手机](#配对手机)。`./p2s status` 会列出 `http://<Mac>.local:8765` 和可用的备用 IP 地址。手机离开这个网络会断线，回来后自动重连。

### 服务器中转

请使用可信的服务器。**中转服务器能读到请求内容**，因为 HTTPS 在这里解密。

- 准备一台 Debian 或 Ubuntu 服务器，安装 nginx 和 Certbot，开放 80 和 443 端口。
- 把 `sky.example.com` 换成指向这台服务器的域名，`my-server` 换成能以 root 免密登录的 SSH 别名。
- 为隧道预留服务器端口 `18765`，端口被占用时隧道会重试，保留原有进程。

```sh
./p2s relay sky.example.com my-server
./p2s install --public-url https://sky.example.com
./p2s tunnel my-server
```

首次配置时运行一次 `relay`，设置 nginx 并申请证书。Mac 主动连服务器建立 SSH 隧道，家里的路由器无需做端口转发。

## 配对手机

在 Mac 的 **系统设置 → 隐私与安全性 → 辅助功能** 里打开 **Phone2Skydive**。只收文字时，可以拒绝“屏幕与系统音频录制”权限。需要截图再打开。

点 Mac 菜单里的「配对 iPhone」，或在源码目录运行 `./p2s pair`。

<p align="center">
  <img src="docs/zh-CN/pairing.svg" width="100%" alt="在 Mac 运行 ./p2s pair，用 iPhone 相机扫码，在 Safari 里添加到主屏幕。">
</p>

1. 用 iPhone 相机扫二维码，在 Safari 打开链接。
2. 点 **分享 → 添加到主屏幕**，再从新图标打开 **Phone2Sky**。
3. 如果显示 **配对手机**，输入 Mac 显示的 6 位配对码。已有主屏幕图标也可直接用这一步重新配对。

二维码和配对码在 **5 分钟内**各能用一次。连续输错 5 次，两者一起失效。再次点「配对」可生成新的一组。

**试着发送「列出 Mac 上打开的应用」。** 手机会显示「执行中」，随后收到文字答复。看到「请求」时，直接回复 Skydive 需要的信息。手机与 Mac 菜单默认跟随系统语言，中文环境用简体中文，其他环境用英文，可在界面内切换。命令行可指定 `P2S_LANG=zh` 或 `P2S_LANG=en`。

## 日常操作

<p align="center">
  <img src="docs/zh-CN/controls.svg" width="100%" alt="点麦克风听写，点箭头发送。任务执行时，清空输入框就能看到方形停止键。">
</p>

- 点**麦克风**说话，停顿或再点一次结束听写，改好文字后自己发送。打字、发送、切到后台都会停止收音，单次最长 60 秒。
- 任务执行时可以**追加指令**。Skydive 提示「继续」或「重试」时，手机上能直接点。
- 执行中清空输入框，点**方形按钮**停止当前任务。暂时不想接收新指令，在设置里打开「暂停远程操控」。

<p align="center">
  <img src="docs/zh-CN/chat.png" width="36%" alt="聊天示例，Skydive 请求确认，用户补充要求后继续执行">
  &nbsp;&nbsp;
  <img src="docs/zh-CN/settings.png" width="36%" alt="设置面板，可管理通知、截图、文字答复、保持唤醒、暂停和断开连接">
</p>

截图使用示例对话。点右上角的滑杆按钮进入设置。手机与 Mac 共享配置，通知由每台手机单独决定。

<details>
<summary><strong>手机设置与 Mac 命令对照</strong></summary>

| 手机 | 作用 | Mac |
|---|---|---|
| 任务完成时通知我 | 仅本机生效 | 在手机上设置 |
| 完成后回传截图 | 任务结束时截取 Mac 主屏幕 | `./p2s set view on\|off` |
| 让 Skydive 用文字答复 | 在消息末尾附上答复要求 | `./p2s set hint on\|off` |
| 保持 Mac 唤醒 | 避免 Mac 休眠 | `./p2s set awake on\|off` |
| 暂停远程操控 | 暂停新指令，仍可停止任务 | `./p2s pause` · `./p2s resume` |
| 清空聊天记录 | 删除 Mac 上的聊天记录和截图 | `./p2s clear` |
| 退出此设备 | 撤销当前会话 | `./p2s devices` 后运行 `./p2s revoke ID` |
| 仅限 Mac | 撤销所有手机的授权 | `./p2s disconnect` |
| 配对 | 输入配对码 | `./p2s pair` |

用 `./p2s set hint-text "自定义要求"` 修改附在每条消息后的话，`./p2s set hint-text default` 恢复默认。默认要求 Skydive 在答复前写 `回复：`，需要你补充信息时写 `请求：`。

</details>

<details>
<summary><strong>语音处理和通知条件</strong></summary>

网页麦克风需要 HTTPS、麦克风权限和浏览器的[语音识别](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)支持。识别语言跟随浏览器，有可用的本机识别能力时优先在设备上处理。浏览器也可能把音频交给语音服务商。Phone2Skydive 只把你点发送后的文字交给 Mac，不录音，也不转发音频。

网页麦克风不可用时，点键盘上的麦克风键听写。若看不到，检查 iPhone 的 **设置 → 通用 → 键盘 → 启用听写**。

[网页推送](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)需要 HTTPS 中转和 iOS 16.4 或更高版本。从主屏幕图标进入，打开 **任务完成时通知我**，允许通知。聊天页在后台时，Mac 会在任务结束后发送加密通知，预览里可能出现答复内容。

网页听写和通知送达仍待 iPhone 真机验证。

</details>

## 消息往返

<p align="center">
  <img src="docs/zh-CN/roundtrip.svg" width="100%" alt="手机发出文字，Mac 服务通过 skyctl 输入，读取 Skydive 任务标题后把答复推回手机。">
</p>

**实验性集成。** [Mac 服务](host/server.ts)调用 [skyctl](mac/skyctl/main.swift)，通过 macOS 辅助功能把消息打进 Skydive。默认会请 Skydive 把简短答复或请求写进任务标题。服务从本地任务库读取标题，再把进度和答复推给[聊天页面](web/app.js)。文字答复无需录屏权限。

- 每条消息上限为 1,500 个 UTF-16 码元。
- 缺少任务标题时会提示结果未知。普通标题可能只描述任务，无法确认操作结果。
- 服务重启后，会继续跟踪开始时间距今不到 30 分钟的未完成任务。看到「不确定这条有没有执行完」时，**先在 Mac 上确认，再决定是否重发**。

### 隐私与访问权限

- **只配对可信设备**。配对后的浏览器可指挥已解锁的 Mac、读历史和改设置。重要操作请在电脑前监督。
- **每个浏览器独立授权**。一次性二维码或配对码换取 HttpOnly Cookie，主屏幕启动地址为 `/`。Mac 只保存设备凭证的摘要。Safari 和主屏幕应用可能分别占用一个授权。
- **撤销权限**。在 Mac 菜单操作，或运行 `./p2s devices` 后用 `./p2s revoke ID` 撤销一台设备。`./p2s disconnect` 让所有设备失效。
- 聊天记录保存在 Mac 的 `~/Library/Application Support/Phone2Skydive/`，同目录还存放密钥、设置和最近 100 张截图。草稿保存在当前标签页的会话存储里。断开连接会保留 Mac 上的历史记录。

## 故障排查

先运行 `./p2s status` 和 `./p2s logs`。中转模式下，`host` 和 `tunnel` 都应显示 `running`。

| 现象 | 处理 |
|---|---|
| Safari 打不开 `.local` 地址 | 改用 `./p2s status` 列出的 IP 地址，再输入配对码。旧 IP 变化后，重新添加主屏幕图标。 |
| IP 也打不开或显示 `Forbidden` | 检查访客网络隔离、VPN 路由和 Mac 防火墙是否允许 Bun 通信。直连只接受本地网段，跨网请用中转。 |
| 配置中转时报 `no certificate` | HTTPS 尚未启用。检查域名解析和 80 端口，重跑 `./p2s relay sky.example.com my-server`。 |
| **Mac 不在线，正在重试** | 唤醒 Mac，检查网络、隧道、SSH 免密登录和服务器 443 端口。 |
| **服务没有运行** | 运行 `./p2s start`。首次安装请从[快速开始](#快速开始)操作。 |
| **Skydive 未打开**或缺少**辅助功能**权限 | 在 ChatGPT 里启动 Skydive，检查[辅助功能授权](#配对手机)。 |
| 无答复或只有任务名 | 打开「让 Skydive 用文字答复」。Skydive 升级也可能改变 `skyctl` 依赖的界面或任务库结构。 |
| 没有通知或麦克风不可用 | 查看[语音处理和通知条件](#日常操作)。直连时可用键盘听写。 |

<details>
<summary><strong>升级、切换连接方式和卸载</strong></summary>

菜单栏应用升级时退出并替换旧版。卸载时先关闭登录启动，再退出并移除应用。

命令行安装的后台服务登录后自动启动，意外退出后自动重启。用 `./p2s stop`、`./p2s start` 或 `./p2s restart` 手动控制。

- **升级**。运行 `git pull --ff-only && ./p2s restart`。若[启动程序](mac/launcher/main.swift)有改动，重新运行安装命令并检查 macOS 授权。
- **切换**。`./p2s install --lan` 切回直连并移除隧道。改用[服务器中转](#服务器中转)时重走中转步骤。地址变化后，重新配对并替换主屏幕图标。
- **卸载**。`./p2s uninstall` 移除 Mac 后台服务。若要清除本地数据，手动删除上述数据目录和 `~/Library/Logs/Phone2Skydive.log`，撤销系统授权并清除手机的网站数据。
- **停用中转**。删除服务器 `/etc/nginx/sites-enabled/` 和 `/etc/nginx/sites-available/` 下的 `phone2skydive.conf`。测试并重载 nginx 后，再删除 `/var/www/p2s-acme` 和证书（`certbot delete --cert-name phone2skydive`）。

</details>

## 开发

前端使用原生 HTML、CSS 和 JavaScript，服务使用 Bun 内置的 HTTP 和 SQLite 功能。已在 macOS 27 和 Bun 1.4 上测试。

<p align="center">
  <img src="docs/zh-CN/footprint.svg" width="100%" alt="首次加载下载 gzip 压缩的 HTML、CSS 和 JavaScript。脚本和样式命中缓存后，只需重新下载 HTML。">
</p>

图中统计全新服务在未配对时返回的 gzip 响应体大小。再次打开假设 CSS 和 JavaScript 已命中缓存。统计不含请求头和响应头、图标、应用清单、聊天流量及截图。

```sh
bun test host/
bun tools/draw-docs.ts
./scripts/package.sh   # Apple 芯片 Mac 上构建临时签名安装包
```

运行 [draw-docs.ts](tools/draw-docs.ts) 可重新测量页面大小并绘制两套图表。

测试通过本地端口和 [Skydive 替身](host/fake-skyctl.ts)验证两种连接方式、配对、访问控制、任务恢复和推送加密。安装与中转脚本测试使用模拟的系统工具。

<details>
<summary><strong>在前台启动服务</strong></summary>

本地调试请使用空闲端口和独立数据目录。以下命令会操作真实的 Skydive。

```sh
P2S_DATA="$(mktemp -d)" \
  ./run.sh --lan --port 8766 --pair
```

前台调试中转时，确保默认端口空闲、隧道已启动，运行 `./run.sh --public-url https://sky.example.com`。修改 `web/` 后刷新页面，修改 `host/` 后重启服务。Skydive 升级后，可用 `bin/skyctl dump` 检查辅助功能界面树，注意保护输出中的私人信息。

</details>

非官方项目，与 OpenAI 无关。[版本记录](CHANGELOG.md) · [安全说明](SECURITY.md) · [MIT 许可](LICENSE) · [English](README.md)
