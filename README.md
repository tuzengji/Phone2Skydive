# Phone2Skydive

在 iPhone 上用文字指挥 Mac 上的 Skydive：发一句话，Skydive 在 Mac 上执行，手机收到它的文字答复或请求。

<p align="center">
  <img src="docs/chat.png" width="280" alt="聊天界面">
  &nbsp;&nbsp;
  <img src="docs/settings.png" width="280" alt="设置面板">
</p>

非官方项目，与 OpenAI 无关。

## 特点

- **只传文字**：答复是一行字。截图要手动打开，且只在任务完成后传一张；不传视频
- **轻**：零第三方依赖。页面首次加载 15 KB，再次打开 2.5 KB；Mac 端常驻进程合计约 50 MB 内存，CPU 占用不到 1%
- **换网络不掉线**：手机和 Mac 各自切换网络后自动重连，断开期间的答复重连后补齐
- **任务完成时通知**：应用不在前台时，结果以系统通知送达
- **两端都能设置**：手机上的设置面板，Mac 上的 `./p2s`
- **不用装 App**：Safari 打开，“添加到主屏幕”

## 结构

```
iPhone 主屏幕应用（web/）
   │ HTTP(S)，同一 Wi-Fi 直连，或经你自己的服务器中转
Mac 上的 host（host/server.ts）
   │ 调用
skyctl（mac/skyctl/main.swift） ──► Skydive.app
```

| 部分 | 职责 |
|---|---|
| `skyctl` | 用辅助功能往 Skydive 输入框打字、回车、按停止；读状态和本地任务库 |
| `host` | 聊天记录、把 Skydive 的活动拼成答复、推送给手机、鉴权 |
| `web` | 聊天页面 |
| `Phone2Skydive.app` | 后台服务的外壳，系统权限授给它 |

Skydive 没有 API，所以：

- **输入**是把文字打进它的输入框并回车。
- **答复**取自任务标题。Skydive 平时把答复画在 Mac 屏幕上，手机看不到；任务标题却是本地任务库里的明文。每条消息后面会附一句话，让它把答复写进标题：`回复：…` 是答复，`请求：…` 是需要你确认或补充的事。
- **状态**取自输入框面板的辅助功能树：是否在执行、网络提示、可按的按钮。

## 安装

需要：装有 Skydive 的 Mac、Xcode 命令行工具（`xcode-select --install`）、[Bun](https://bun.sh)。

```sh
git clone https://github.com/tuzengji/Phone2Skydive && cd Phone2Skydive
```

### 同一 Wi-Fi 下使用

```sh
./p2s install --lan
./p2s pair
```

### 任何网络下使用

需要一台有公网 IP 的服务器（Debian/Ubuntu，装好 nginx 和 certbot，root 可 SSH 登录）和一个指向它的域名。Mac 主动连服务器，家里的路由器不用做任何设置。

```sh
./p2s relay sky.example.com my-server       # 服务器：nginx + HTTPS 证书，只做一次
./p2s install --public-url https://sky.example.com
./p2s tunnel my-server
./p2s pair
```

### 授权和配对

1. 系统设置 → 隐私与安全性 → 辅助功能，打开 Phone2Skydive。要用截图，再打开“屏幕与系统音频录制”。
2. `./p2s pair` 弹出二维码。iPhone 相机扫码，在 Safari 里点“分享 → 添加到主屏幕”。

后台服务登录后自动启动、退出后自动重启。

## 设置

手机端点右上角的按钮，Mac 端用 `./p2s`。两边改的是同一份配置，即时同步。

| 设置 | 手机端 | Mac 端 |
|---|---|---|
| 任务完成时通知我 | 开关（每台手机各自决定） | |
| 完成后回传截图 | 开关 | `./p2s set view on\|off` |
| 让 Skydive 用文字答复 | 开关 | `./p2s set hint on\|off` |
| 自定义附在消息后的要求 | | `./p2s set hint-text "<话>"`，`default` 恢复 |
| 保持 Mac 唤醒 | 开关 | `./p2s set awake on\|off` |
| 暂停远程操控 | 开关 | `./p2s pause` / `./p2s resume` |
| 清空聊天记录 | 按钮 | `./p2s clear` |
| 断开连接 | 按钮 | `./p2s disconnect` |
| 配对 | 输入配对码 | `./p2s pair` |
| 查看状态 | 状态栏 | `./p2s status` |
| 启停服务 | | `./p2s start \| stop \| restart \| logs` |

- **断开连接**会换一把新密钥，所有已配对的手机同时失效。
- **重新配对**：`./p2s pair` 同时给出二维码和 6 位配对码。新手机扫二维码；已经在主屏幕上的手机输入配对码（5 分钟内有效，只能用一次，输错 5 次作废）。
- **暂停**期间手机发来的指令不会交给 Skydive，停止按钮仍然有效。
- **通知**需要 HTTPS 地址、iOS 16.4 以上，并且是从主屏幕打开的应用。通知内容在 Mac 上加密，只有那台手机能解开，途经苹果的推送服务。

## 安全

- 配对密钥是 24 字节随机数，存在 `~/Library/Application Support/Phone2Skydive/token`；断开连接即作废
- 密钥在主屏幕应用的启动地址里，所以中转服务器的 nginx 不记访问日志
- host 默认只监听 127.0.0.1；中转模式下公网入口只有 nginx 的 HTTPS
- 手机能做的事：发消息、停止、按 Skydive 自己的“继续/重试”、改上表里的设置
- 同一 Wi-Fi 直连是明文 HTTP，只在可信网络用

## 限制

- Mac 必须开机、已登录、未锁屏，Skydive 已打开
- 答复是否写进标题取决于 Skydive 是否照做；没照做时手机显示它自己起的标题或“完成”
- Skydive 的界面文案或任务库结构变了，`skyctl` 要跟着改；`bin/skyctl dump` 看当前界面结构
- 重新编译 `mac/launcher/main.swift` 后要重新授权；改 `skyctl` 不用

## 开发

```sh
./run.sh --lan --pair     # 前台运行；改 web/ 即时生效，改 host/ 后重启
bun test host/            # 通知加密对照 RFC 8291 的标准示例
```

## 许可

[MIT](LICENSE)
