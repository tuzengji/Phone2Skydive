<h1 align="center"><img src="docs/hero.svg" width="100%" alt="Phone2Skydive"></h1>

<p align="center"><a href="#中文">中文</a> | <a href="#english">English</a></p>

## 中文

在 iPhone 上发一句话，Mac 上的 Skydive 照着做，手机收到它的文字答复或请求。非官方项目，与 OpenAI 无关。

<p align="center">
  <img src="docs/chat.png" width="280" alt="聊天界面">
  &nbsp;&nbsp;
  <img src="docs/settings.png" width="280" alt="设置面板">
</p>

- **只传文字**：答复是一行字。截图要你手动打开，任务完成后只传一张；不传视频
- **轻**：零第三方依赖。页面首次加载 17 KB，再次打开 2.5 KB；Mac 端常驻进程合计约 50 MB 内存，CPU 占用不到 1%
- **两种连接方式**：同一 Wi-Fi 直连，或经你自己的服务器中转
- **语音输入**：点麦克风说话，文字填进输入框，改好后自己发送
- **两端都能设置**：手机上的设置面板，Mac 上的 `./p2s`
- **不用装 App**：Safari 打开，“添加到主屏幕”

### 两种连接方式

<p align="center"><img src="docs/modes.svg" width="100%" alt="两种连接方式：同一 Wi-Fi 直连，手机经 Wi-Fi 用 HTTP 连到 Mac；服务器中转，手机经 HTTPS 连到你的服务器，服务器经 SSH 隧道连到 Mac"></p>

| | 同一 Wi-Fi 直连 | 服务器中转 |
|---|---|---|
| 需要 | 手机和 Mac 连着同一个 Wi-Fi | 一台有公网 IP 的服务器，一个域名 |
| 手机访问 | `http://<Mac>.local:8765` | `https://<域名>` |
| 数据经过 | 你的 Wi-Fi | 你的服务器 |
| 传输 | 明文 HTTP | HTTPS |
| 手机离开这个 Wi-Fi | 断开，回来后自己重连 | 照常使用 |
| 任务完成时的通知 | 没有 | 有 |
| 网页语音识别 | 没有，改用键盘听写 | 有 |
| 安装 | `./p2s install --lan` | `./p2s install --public-url <网址>` |

聊天、停止、截图和设置在两种方式下相同。通知和网页语音识别要 HTTPS，iOS 不向 HTTP 页面开放。

只在家里用、不想管服务器，选直连。出门也要用，或者要通知，选中转。一次装一种，换一种时重新运行对应的 `./p2s install`。

### 工作方式

<p align="center"><img src="docs/roundtrip.svg" width="100%" alt="一条消息的往返：手机发一句话，Mac 把它打进 Skydive 的输入框，Skydive 执行并把答复写进任务标题，手机收到文字"></p>

Skydive 没有 API。Mac 上的 `skyctl` 用辅助功能把你的话打进它的输入框，再按回车。Skydive 把答复画在 Mac 屏幕上，手机看不到；任务标题却是本地任务库里的明文。所以每条消息后面附一句话，请它把答复写进标题：`回复：…` 是答复，`请求：…` 是要你确认或补充的事。

| 部分 | 职责 |
|---|---|
| `skyctl`（`mac/skyctl/`） | 往 Skydive 输入框打字、回车、按停止；读状态和本地任务库 |
| `host`（`host/`） | 配对和鉴权、聊天记录、把 Skydive 的活动拼成答复、推给手机 |
| `web`（`web/`） | 手机上的聊天页面 |
| `Phone2Skydive.app` | 后台服务的外壳，系统权限授给它 |

### 安装

准备：装有 Skydive 的 Mac、Xcode 命令行工具（`xcode-select --install`）、[Bun](https://bun.sh)。在 macOS 27 和 Bun 1.4 上测试过。

```sh
git clone https://github.com/tuzengji/Phone2Skydive && cd Phone2Skydive
```

#### 同一 Wi-Fi 直连

```sh
./p2s install --lan
./p2s pair
```

`./p2s status` 列出手机要访问的地址：Mac 的 `.local` 名字，和一个备用的 IP 地址。Mac 换了 IP，`.local` 名字照样能用。

#### 服务器中转

准备一台有公网 IP 的服务器（Debian 或 Ubuntu，装好 nginx 和 certbot，root 能 SSH 登录）和一个指向它的域名。Mac 主动连服务器，家里的路由器不用设置。

```sh
./p2s relay sky.example.com my-server       # 服务器上配好 nginx 和 HTTPS 证书，只做一次
./p2s install --public-url https://sky.example.com
./p2s tunnel my-server                      # 保持 Mac 到服务器的 SSH 隧道
./p2s pair
```

`my-server` 是 `ssh my-server` 能免密登录的主机名。

#### 授权

第一次安装后，到“系统设置 → 隐私与安全性 → 辅助功能”打开 Phone2Skydive。要用截图，再打开“屏幕与系统音频录制”。

#### 配对

`./p2s pair` 弹出二维码，同时给出 6 位配对码。两者 5 分钟内有效，各能用一次。

1. 用 iPhone 相机扫二维码，在 Safari 里打开。直连方式下，手机这时要连着 Mac 所在的 Wi-Fi。
2. 点“分享 → 添加到主屏幕”。以后从主屏幕图标进入。
3. 主屏幕应用显示“这台手机还没配对”时，输入那 6 位配对码。

后台服务在登录后自己启动，退出后自己重启。

#### 升级、换连接方式、卸载

```sh
git pull && ./p2s restart                    # 升级
./p2s install --lan                          # 换成直连，同时撤掉隧道
./p2s install --public-url https://<域名>    # 换成中转，再运行 ./p2s tunnel my-server
./p2s uninstall                              # 移除后台服务
```

换连接方式后地址变了：删掉旧的主屏幕图标，重新 `./p2s pair`。

`./p2s uninstall` 只移除后台服务。下面这些要自己删：

- `~/Library/Application Support/Phone2Skydive`（密钥、聊天记录、截图）和 `~/Library/Logs/Phone2Skydive.log`
- “系统设置”里给 Phone2Skydive 的辅助功能和屏幕录制授权
- 服务器上的 `/etc/nginx/sites-enabled/phone2skydive.conf`、`/etc/nginx/sites-available/phone2skydive.conf`、`/var/www/p2s-acme`，以及证书（`certbot delete --cert-name phone2skydive`）

### 设置

手机上点右上角的按钮，Mac 上用 `./p2s`。两边改同一份配置，改完对方立刻看到。

| 设置 | 手机 | Mac |
|---|---|---|
| 任务完成时通知我 | 开关，每台手机各自决定 | |
| 完成后回传截图 | 开关 | `./p2s set view on\|off` |
| 让 Skydive 用文字答复 | 开关 | `./p2s set hint on\|off` |
| 自定义附在消息后的要求 | | `./p2s set hint-text "<话>"`，`default` 恢复 |
| 保持 Mac 唤醒 | 开关 | `./p2s set awake on\|off` |
| 暂停远程操控 | 开关 | `./p2s pause`、`./p2s resume` |
| 清空聊天记录 | 按钮 | `./p2s clear` |
| 断开连接 | 按钮 | `./p2s disconnect` |
| 配对 | 输入配对码 | `./p2s pair` |
| 查看状态和连接方式 | 状态栏、设置面板底部 | `./p2s status` |
| 启停服务 | | `./p2s start\|stop\|restart\|logs` |

- **断开连接**换一把新密钥，已配对的手机全部失效。
- **暂停**期间，host 不把手机发来的指令交给 Skydive；停止按钮照常有效。
- **通知**要中转方式、iOS 16.4 以上，并且从主屏幕图标打开应用。Mac 把通知内容加密后交给苹果的推送服务，只有那台手机解得开。

### 语音输入

点输入框右侧的麦克风说话，文字跟着出现在光标处；输入框没在用时接在末尾。一句说完它自己停，再点一次提前结束。它不替你发送。你打字、发送或切到后台，它都立刻停止收音；单次最长 60 秒。

- **语音在哪里处理**：浏览器自带的语音识别。Safari 把音频交给苹果，和键盘上的麦克风键一样；Chrome 交给谷歌，浏览器支持本机识别时在本机完成。音频不经过 Mac 和中转服务器，本项目不接触也不保存。
- **需要**：中转方式的 HTTPS 地址，首次使用时允许麦克风。提示不能用语音识别时，打开 iPhone 的“设置 → 通用 → 键盘 → 启用听写”。识别语言跟随手机的系统语言。
- **用不了时**：直连方式，或者系统不让主屏幕应用做语音识别时，点麦克风会提示改用键盘上的麦克风键。听写的结果一样进输入框。

### 安全

- 没配对的手机只看得到配对页面。它发来的其他请求，host 不读内容就拒绝。
- 二维码里是一张一次性票据，5 分钟后作废；密钥不在里面。配对码输错 5 次，这一轮的二维码和配对码一起作废。
- 密钥是 24 字节随机数，存在 `~/Library/Application Support/Phone2Skydive/token`。`./p2s disconnect` 换一把新的。
- 主屏幕应用的启动地址里带着密钥，所以中转服务器的 nginx 不记访问日志。
- **直连**：host 只应答这台 Mac 的 Wi-Fi 或有线网段里的设备，别处来的请求一律 403。传输是明文 HTTP：能在这个 Wi-Fi 上抓包的人看得到聊天内容，也拿得到密钥。只在你信任的网络用；公共或多人共用的 Wi-Fi 选中转。
- **中转**：host 只监听 127.0.0.1，公网入口只有 nginx 的 HTTPS。nginx 解密后把请求转给 Mac，这台服务器看得到全部内容，所以用你自己的服务器。
- 手机能做的事：发消息、停止、按 Skydive 自己的“继续”和“重试”、改上表里的设置。

### 限制

- Mac 要开着机、已登录、没锁屏，Skydive 已打开
- host 在任务中途重启，会接着等原来那条答复；Skydive 中途退出，手机会收到“不确定这条有没有执行完”
- Skydive 没照要求把答复写进标题时，手机显示它自己起的标题，或者“完成”
- Skydive 改了界面文案或任务库结构，`skyctl` 要跟着改；`bin/skyctl dump` 输出当前的界面结构
- 重新编译 `mac/launcher/main.swift` 后要重新授权；改 `skyctl` 不用
- 界面和 `./p2s` 的输出只有中文
- 通知和网页语音识别还没在 iPhone 真机上验证过；iOS 是否向主屏幕应用开放这两项，随系统版本变化

### 故障排查

| 现象 | 处理 |
|---|---|
| 直连：扫码后 Safari 打不开 | 确认手机和 Mac 连着同一个 Wi-Fi。在 Safari 里输入 `./p2s pair` 给出的备用地址（`http://<IP>:8765`），再输入配对码 |
| 直连：备用地址也打不开 | 路由器的“AP 隔离”和访客网络不让设备互相访问，换一个网络。手机上开着的 VPN 先关掉。Mac 的防火墙拦了 `bun` 的话，在“系统设置 → 网络 → 防火墙”里放行 |
| 直连：以前能用，现在打不开 | `./p2s status` 看服务和当前地址。主屏幕图标认的是安装时的地址；当时用的是 IP 而 IP 已经变了，就重新扫码添加 |
| 直连：页面只有 `Forbidden` | 请求不是从 Mac 所在的网段来的，比如经过了 VPN 或端口转发。这种情况用中转 |
| 直连：没有通知开关，麦克风提示用键盘听写 | 直连是 HTTP，这两项要 HTTPS。需要它们就换成中转 |
| 中转：页面显示“Mac 不在线，正在重试” | 隧道断了：Mac 睡眠、关机或没有网络。`./p2s status` 里 tunnel 应是 running；`./p2s logs` 看原因 |
| 中转：`./p2s relay` 报 `no certificate` | 证书没签下来，服务器此时只开了 80 端口。确认域名解析到这台服务器、80 端口对外开放，再运行一次 |
| 中转：`./p2s tunnel` 起不来 | `ssh my-server` 要能免密登录；服务器的 443 端口要对外开放 |
| 显示“这台手机还没配对” | 在 Mac 上运行 `./p2s pair`，输入 6 位配对码 |
| `./p2s pair` 说“服务没有运行” | `./p2s start`，再用 `./p2s logs` 看输出 |
| 状态栏显示“Skydive 未打开” | 在 ChatGPT 里启动 Skydive |
| 消息发出后提示没有“辅助功能”权限 | 到“系统设置 → 隐私与安全性 → 辅助功能”打开 Phone2Skydive |
| 答复只有“完成” | Skydive 没把答复写进标题。确认“让 Skydive 用文字答复”开着 |

### 开发

```sh
./run.sh --lan --pair                           # 前台运行，直连
./run.sh --public-url https://sky.example.com   # 前台运行，中转；隧道另起
bun test host/
```

改 `web/` 立刻生效，改 `host/` 后重启。测试不需要 Skydive，也不连任何服务器：`host/fake-skyctl.ts` 冒充 Skydive，安装和中转脚本在沙盒里对着替身运行。测试覆盖两种连接方式下的配对、鉴权和一次完整收发，host 重启或 Skydive 中途退出后答复的去向，来源过滤，以及通知加密（对照 RFC 8291 的示例）。

### 许可

[MIT](LICENSE)

---

## English

Send a line from your iPhone. Skydive carries it out on your Mac, and the phone gets its answer, or its question, as text. Unofficial; no connection to OpenAI.

<p align="center">
  <img src="docs/chat.png" width="280" alt="The chat screen">
  &nbsp;&nbsp;
  <img src="docs/settings.png" width="280" alt="The settings sheet">
</p>

- **Text only**: an answer is one line. You switch screenshots on yourself, and then a finished task brings one; no video
- **Light**: no third-party dependencies. The page costs 17 KB on first load and 2.5 KB after that; the Mac side holds about 50 MB of memory and under 1% CPU
- **Two ways to connect**: straight over the Wi-Fi you share with the Mac, or through a server of your own
- **Voice input**: tap the microphone and talk; the words land in the input for you to edit and send
- **Settings on both ends**: a sheet on the phone, `./p2s` on the Mac
- **No app to install**: open it in Safari and choose Add to Home Screen

The interface and the output of `./p2s` are in Chinese. This section quotes each label you need, with a translation.

### Two ways to connect

<p align="center"><img src="docs/modes.en.svg" width="100%" alt="Two ways to connect. Same Wi-Fi, direct: the iPhone reaches the Mac over the Wi-Fi they share by plain HTTP. Through your server: the iPhone reaches your server by HTTPS and the server reaches the Mac down an SSH tunnel"></p>

| | Same Wi-Fi, direct | Through your server |
|---|---|---|
| You need | the phone and the Mac on one Wi-Fi | a server with a public IP, and a domain |
| The phone opens | `http://<Mac>.local:8765` | `https://<domain>` |
| Traffic passes through | your Wi-Fi | your server |
| Transport | plain HTTP | HTTPS |
| When the phone leaves that Wi-Fi | it disconnects, and reconnects by itself on return | nothing changes |
| Notification when a task ends | no | yes |
| In-page speech recognition | no; use the keyboard's dictation key | yes |
| Install | `./p2s install --lan` | `./p2s install --public-url <URL>` |

Chat, stop, screenshots and settings are the same in both. Notifications and in-page speech recognition need HTTPS; iOS withholds them from HTTP pages.

Pick direct if you use it at home and want no server to look after. Pick the server if you want it away from home, or want notifications. One mode is installed at a time; run the other `./p2s install` to switch.

### How it works

<p align="center"><img src="docs/roundtrip.en.svg" width="100%" alt="A message there and back: the phone sends a line, the Mac types it into Skydive, Skydive does the task and writes its answer in the task title, and the phone gets that as text"></p>

Skydive has no API. On the Mac, `skyctl` uses Accessibility to type your line into Skydive's input and press Return. Skydive draws its answer on the Mac's screen, where the phone cannot see it; the task title, though, is plain text in the local task store. So each message carries a request to put the answer in the title: `回复：…` (reply) marks an answer, `请求：…` (request) marks something Skydive needs you to confirm or add.

| Part | Job |
|---|---|
| `skyctl` (`mac/skyctl/`) | types into Skydive, presses Return and Stop; reads its state and the local task store |
| `host` (`host/`) | pairing and access, chat history, turning Skydive's activity into replies, pushing them to the phone |
| `web` (`web/`) | the chat page on the phone |
| `Phone2Skydive.app` | the shell of the background service; macOS grants its permissions to this app |

### Install

You need a Mac with Skydive, the Xcode command line tools (`xcode-select --install`) and [Bun](https://bun.sh). Tested on macOS 27 with Bun 1.4.

```sh
git clone https://github.com/tuzengji/Phone2Skydive && cd Phone2Skydive
```

#### Same Wi-Fi, direct

```sh
./p2s install --lan
./p2s pair
```

`./p2s status` lists the addresses the phone can open: the Mac's `.local` name, and its IP address as a spare. The `.local` name keeps working when the Mac gets a new IP.

#### Through your server

Have a server with a public IP (Debian or Ubuntu, with nginx and certbot installed and root reachable over SSH) and a domain that points to it. The Mac dials out to the server, so your home router needs no setup.

```sh
./p2s relay sky.example.com my-server       # on the server: nginx and an HTTPS certificate, once
./p2s install --public-url https://sky.example.com
./p2s tunnel my-server                      # holds the SSH tunnel from the Mac to the server
./p2s pair
```

`my-server` is a host name that `ssh my-server` logs in to without a password.

#### Permissions

After the first install, open System Settings → Privacy & Security → Accessibility and switch on Phone2Skydive. For screenshots, switch it on under Screen & System Audio Recording too.

#### Pair

`./p2s pair` opens a QR code and prints a six-digit code. Each works once, and both lapse after five minutes.

1. Scan the QR code with the iPhone's camera and open the link in Safari. In direct mode the phone must be on the Mac's Wi-Fi for this.
2. Tap Share → Add to Home Screen. From then on, open the app from that icon.
3. If the Home Screen app says “这台手机还没配对” (this phone is not paired yet), type the six-digit code.

The background service starts when you log in and restarts if it exits.

#### Upgrade, switch modes, uninstall

```sh
git pull && ./p2s restart                    # upgrade
./p2s install --lan                          # switch to direct; this also removes the tunnel
./p2s install --public-url https://<domain>  # switch to the server, then ./p2s tunnel my-server
./p2s uninstall                              # remove the background service
```

Switching modes changes the address: delete the old Home Screen icon and run `./p2s pair` again.

`./p2s uninstall` removes the background service and nothing else. Delete the rest by hand:

- `~/Library/Application Support/Phone2Skydive` (the key, chat history, screenshots) and `~/Library/Logs/Phone2Skydive.log`
- Phone2Skydive's Accessibility and Screen Recording entries in System Settings
- on the server: `/etc/nginx/sites-enabled/phone2skydive.conf`, `/etc/nginx/sites-available/phone2skydive.conf`, `/var/www/p2s-acme`, and the certificate (`certbot delete --cert-name phone2skydive`)

### Settings

On the phone, tap the button at the top right. On the Mac, use `./p2s`. Both edit one configuration, and each side sees the other's change at once.

| Setting (label in the app) | Phone | Mac |
|---|---|---|
| Notify me when a task ends (任务完成时通知我) | switch, per phone | |
| Send a screenshot when done (完成后回传截图) | switch | `./p2s set view on\|off` |
| Ask Skydive for a text answer (让 Skydive 用文字答复) | switch | `./p2s set hint on\|off` |
| Your own wording for that request | | `./p2s set hint-text "<words>"`; `default` restores it |
| Keep the Mac awake (保持 Mac 唤醒) | switch | `./p2s set awake on\|off` |
| Pause remote control (暂停远程操控) | switch | `./p2s pause`, `./p2s resume` |
| Clear chat history (清空聊天记录) | button | `./p2s clear` |
| Disconnect (断开连接) | button | `./p2s disconnect` |
| Pair | type the code | `./p2s pair` |
| Status and connection mode | status line, foot of the settings sheet | `./p2s status` |
| Start and stop the service | | `./p2s start\|stop\|restart\|logs` |

- **Disconnect** replaces the key, which locks out each paired phone.
- While **paused**, the host keeps the phone's instructions from Skydive; the stop button still works.
- **Notifications** need server mode, iOS 16.4 or later, and the app opened from its Home Screen icon. The Mac encrypts each notification before handing it to Apple's push service, and only that phone can read it.

### Voice input

Tap the microphone beside the input and talk. The words appear at the caret, or at the end if the input was not in use. It stops by itself when you pause; tap again to stop sooner. It sends nothing for you. Typing, sending, or leaving the app stops the microphone at once, and one take lasts 60 seconds at most.

- **Where the audio goes**: the browser's own speech recognition handles it. Safari hands the audio to Apple, as the keyboard's microphone key does. Chrome hands it to Google, or keeps it on the device where the browser can. No audio passes through the Mac or the relay; this project neither touches nor stores it.
- **You need**: the HTTPS address of server mode, and microphone permission the first time. If the app says speech recognition is unavailable, switch on Settings → General → Keyboard → Enable Dictation on the iPhone. Recognition follows the phone's system language.
- **Where it cannot run**: in direct mode, or where iOS keeps speech recognition from Home Screen apps, the microphone button points you to the keyboard's dictation key. What you dictate there lands in the same input.

### Security

- An unpaired phone sees the pairing page and nothing more. The host refuses its other requests without reading them.
- The QR code holds a single-use ticket that lapses after five minutes; the key is not in it. Five wrong codes end that round's QR code and code together.
- The key is 24 random bytes, kept in `~/Library/Application Support/Phone2Skydive/token`. `./p2s disconnect` replaces it.
- The Home Screen app's start address carries the key, so the relay's nginx keeps no access log.
- **Direct**: the host answers devices on the Mac's own Wi-Fi or Ethernet subnets and returns 403 to the rest. The transport is plain HTTP: anyone who can capture traffic on that Wi-Fi can read the chat and take the key. Use it on a network you trust, and choose server mode on public or shared Wi-Fi.
- **Server**: the host listens on 127.0.0.1 alone, and nginx's HTTPS is the one public way in. nginx decrypts each request before passing it to the Mac, so that server sees all of it. Use a server you own.
- What a phone can do: send messages, stop a task, press Skydive's own Continue and Retry, and change the settings in the table above.

### Limits

- The Mac must be on, logged in and unlocked, with Skydive open
- A host that restarts mid-task goes on waiting for the same reply; if Skydive quits mid-task, the phone is told the outcome is unknown (“不确定这条有没有执行完”)
- When Skydive ignores the request to answer in the title, the phone shows the title Skydive chose, or “完成” (done)
- When Skydive changes its interface text or its task store, `skyctl` has to follow; `bin/skyctl dump` prints the current interface tree
- Rebuilding `mac/launcher/main.swift` means granting the permissions again; rebuilding `skyctl` does not
- The interface and the output of `./p2s` are in Chinese
- Nobody has yet verified notifications or in-page speech recognition on a real iPhone; iOS decides per version whether a Home Screen app gets them

### Troubleshooting

| What you see | What to do |
|---|---|
| Direct: Safari cannot open the page after the scan | Check that the phone and the Mac are on one Wi-Fi. Type the spare address that `./p2s pair` prints (`http://<IP>:8765`) into Safari, then the six-digit code |
| Direct: the spare address fails too | A router's AP isolation, or a guest network, keeps devices apart; use another network. Turn off any VPN on the phone. If the Mac's firewall blocks `bun`, allow it under System Settings → Network → Firewall |
| Direct: it worked before and now will not open | Run `./p2s status` for the service and its current address. The Home Screen icon keeps the address it was added from; if that was an IP that has since changed, scan and add it again |
| Direct: the page says `Forbidden` | The request came from outside the Mac's subnets, through a VPN or a forwarded port for instance. Use server mode for that |
| Direct: no notification switch; the microphone points to the keyboard | Direct mode is HTTP and both need HTTPS. Switch to server mode to get them |
| Server: the page says “Mac 不在线，正在重试” (the Mac is offline, retrying) | The tunnel is down: the Mac is asleep, off or without a network. `./p2s status` should show the tunnel as running; `./p2s logs` shows why it is not |
| Server: `./p2s relay` reports `no certificate` | Let's Encrypt issued nothing, and the server answers on port 80 alone for now. Check that the domain resolves to the server and that port 80 is open, then run it again |
| Server: `./p2s tunnel` will not start | `ssh my-server` must log in without a password, and the server needs port 443 open |
| “这台手机还没配对” (this phone is not paired yet) | Run `./p2s pair` on the Mac and type the six-digit code |
| `./p2s pair` says “服务没有运行” (the service is not running) | Run `./p2s start`, then read `./p2s logs` |
| The status line says “Skydive 未打开” (Skydive is not open) | Start Skydive from ChatGPT |
| A message comes back saying 辅助功能 (Accessibility) is not granted | Switch on Phone2Skydive under System Settings → Privacy & Security → Accessibility |
| The answer is “完成” (done) and nothing else | Skydive left the answer out of the title. Check that “让 Skydive 用文字答复” is on |

### Development

```sh
./run.sh --lan --pair                           # in the foreground, direct
./run.sh --public-url https://sky.example.com   # in the foreground, server mode; start the tunnel yourself
bun test host/
```

Edits under `web/` show up at once; restart after editing `host/`. The tests need no Skydive and contact no server: `host/fake-skyctl.ts` stands in for Skydive, and the install and relay scripts run in a sandbox against stand-ins. They cover pairing, access and a full message round trip in both modes, what becomes of a reply when the host restarts or Skydive quits mid-task, the source filter, and notification encryption against the worked example in RFC 8291.

### License

[MIT](LICENSE)
