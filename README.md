<h1 align="center">
  <img src="docs/hero.svg" width="100%" alt="Phone2Skydive · Text Skydive on your Mac from your iPhone">
</h1>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  &nbsp; / &nbsp;
  <a href="#quick-start">Setup</a> · <a href="#pair-your-iphone">Pair</a> · <a href="#troubleshooting">Help</a>
</p>

With **Phone2Skydive**, you can ask Skydive to organize your Mac’s desktop from your iPhone. Follow its progress, answer questions or stop the task in Safari. You get text replies and, if you opt in, one screenshot at the end. There’s no video stream.

## Quick start

On your Mac, install [Bun](https://bun.sh/) and the Xcode Command Line Tools (`xcode-select --install`). Open Skydive and keep the Mac awake, logged in and unlocked.

```sh
git clone https://github.com/tuzengji/Phone2Skydive.git
cd Phone2Skydive
```

Keep the project folder in place. The background service runs from it. Choose **one** connection below.

<p align="center">
  <img src="docs/modes.svg" width="100%" alt="Same Wi-Fi connects the iPhone to the Mac over HTTP. A remote iPhone connects to your server over HTTPS, then to the Mac through an SSH tunnel.">
</p>

| | [Same Wi-Fi](#same-wi-fi) | [Your own relay](#your-own-relay) |
|---|---|---|
| Network | Trusted Wi-Fi | Internet |
| Server | None | Public IP and domain |
| Transport | Plain HTTP | HTTPS and SSH |
| Dictation | Keyboard | Keyboard or web mic¹ |
| Alerts | None | Home Screen app¹ |

¹ [Browser and iOS requirements](#controls) apply.

### Same Wi-Fi

Use a private network where devices can reach each other. Anyone who can capture this HTTP traffic can read your chat and pairing key.

```sh
./p2s install --lan
```

Connect the iPhone to the Mac’s Wi-Fi, then [pair your iPhone](#pair-your-iphone). Run `./p2s status` to see `http://<Mac>.local:8765` and any fallback IP addresses. The phone reconnects when you return to the network.

### Your own relay

Choose a server you trust. **The relay can read requests** because it terminates HTTPS.

- Point your domain at a Debian or Ubuntu server with nginx, Certbot and ports 80 and 443 open.
- Replace `sky.example.com` with your domain and `my-server` with an SSH alias that logs in as root without prompting.
- Reserve port `18765` on the server. The tunnel script stops any existing listener on that port.

```sh
./p2s relay sky.example.com my-server
./p2s install --public-url https://sky.example.com
./p2s tunnel my-server
```

Run `relay` once for nginx and the certificate. The Mac opens the tunnel, so your home router needs no port forwarding.

## Pair your iPhone

On the Mac, open **System Settings → Privacy & Security → Accessibility** and enable **Phone2Skydive**. You can decline Screen & System Audio Recording unless you want screenshots.

```sh
./p2s pair
```

<p align="center">
  <img src="docs/pairing.svg" width="100%" alt="Run ./p2s pair on the Mac, scan the QR code with Camera and choose Add to Home Screen in Safari.">
</p>

1. Scan the QR code with Camera and open the link in Safari.
2. Tap **Share → Add to Home Screen**, then open **Skydive** from the new icon.
3. If you see **这台手机还没配对** (unpaired), enter the six digits from Terminal. Use this step to reconnect an existing icon.

The QR ticket and six-digit code each work once within **5 minutes**. Five wrong guesses invalidate both. Run `./p2s pair` to start over.

**Try sending “List the apps open on my Mac.”** Look for **执行中** (working), then a reply. **请求** means Skydive needs your input. The phone interface and command-line prompts are in Chinese.

## Controls

<p align="center">
  <img src="docs/controls.svg" width="100%" alt="The microphone fills a draft. The arrow sends it. During a task, an empty input reveals the square Stop button.">
</p>

- Tap the **microphone** and speak. Pause or tap again to finish, then edit and send. Dictation stops after 60 seconds or when you type, send or leave the app.
- Send a **follow-up** while Skydive works. Use **继续** (Continue) or **重试** (Retry) when Skydive offers them.
- Tap the **square** to stop the task. It appears when the input is empty. To pause new instructions, turn on **暂停远程操控** in settings.

<p align="center">
  <img src="docs/chat.png" width="36%" alt="Example chat with a clarification request, a follow-up and a running task">
  &nbsp;&nbsp;
  <img src="docs/settings.png" width="36%" alt="Settings for notifications, screenshots, text replies, wake, pause and disconnect">
</p>

Tap the sliders at the top right for settings. Changes sync with the Mac. Each phone controls its own notifications.

<details>
<summary><strong>Phone labels and Mac commands</strong></summary>

| Phone | Purpose | Mac |
|---|---|---|
| 任务完成时通知我 | Notify this phone | Phone only |
| 完成后回传截图 | Capture the main display at the end of a task | `./p2s set view on\|off` |
| 让 Skydive 用文字答复 | Ask for a text reply | `./p2s set hint on\|off` |
| 保持 Mac 唤醒 | Keep the Mac awake | `./p2s set awake on\|off` |
| 暂停远程操控 | Pause new messages | `./p2s pause` · `./p2s resume` |
| 清空聊天记录 | Delete chat and saved screenshots on the Mac | `./p2s clear` |
| 断开连接 | Revoke access for **all phones** | `./p2s disconnect` |
| 配对 | Pair a phone | `./p2s pair` |

Use `./p2s set hint-text "your wording"` to customize the instruction appended to each message. Restore it with `./p2s set hint-text default`. The default asks for `回复：` before an answer or `请求：` before a request.

</details>

<details>
<summary><strong>Voice and notification requirements</strong></summary>

The in-page microphone needs HTTPS, permission and browser support for [speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). The app uses your browser language and prefers on-device recognition when available. The browser may send audio to its provider. Phone2Skydive sends only the text you submit to the Mac. It does not record or relay audio.

If the microphone is unavailable, use the keyboard’s dictation key. Check **Settings → General → Keyboard → Enable Dictation** on iPhone.

For [Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), use the HTTPS relay on iOS 16.4 or later. Open the Home Screen app, switch on **任务完成时通知我** and allow notifications. The Mac sends an encrypted notification when a task ends while the chat is in the background. The preview can include reply text.

In-page dictation and notification delivery still need verification on a physical iPhone.

</details>

## The message path

<p align="center">
  <img src="docs/roundtrip.svg" width="100%" alt="iPhone sends text to the Mac. The host types it into Skydive with skyctl, reads the task title and streams the reply back.">
</p>

The [Mac host](host/server.ts) uses [skyctl](mac/skyctl/main.swift) and macOS Accessibility to type your message into Skydive. By default it asks Skydive to put a short answer or a request in the task title. The host reads the local task store and streams updates to the [chat page](web/app.js). Text replies work without screen recording.

- Each message can contain up to 1,500 UTF-16 code units.
- If Skydive skips the requested format, you may see a task title or **完成** (done).
- After a restart, the host resumes tracking a saved task less than 30 minutes old. If the outcome is uncertain, **check the Mac before resending**.

### Privacy and access

- **Pair only devices you trust.** An unpaired phone cannot read messages or send commands. Paired devices share one 24-byte key and can change settings. Run `./p2s disconnect` to rotate the shared key, close streams and remove push subscriptions on a running host.
- **Keep launch links private.** The QR contains a temporary ticket. The Home Screen start URL contains the long-lived key. The supplied [nginx configuration](deploy/nginx.conf) disables access logging. Avoid logging full URLs on other proxies.
- The Mac stores the shared key, settings, chat database and up to 100 screenshots in `~/Library/Application Support/Phone2Skydive/`. The phone caches the latest 40 messages. Disconnecting does not erase the Mac’s history.

## Troubleshooting

Start with `./p2s status` and `./p2s logs`. In relay mode, both `host` and `tunnel` should show `running`.

| Symptom | Next step |
|---|---|
| Safari can’t open the `.local` link | Try the IP address from `./p2s status` and enter the pairing code. If an old IP changed, add the new link to your Home Screen. |
| IP fails or the page says `Forbidden` | Check guest Wi-Fi isolation, VPN routing and Mac firewall access for Bun. Direct mode accepts local subnets. Use the relay outside them. |
| `no certificate` during relay setup | Check DNS and inbound port 80, then rerun `./p2s relay sky.example.com my-server`. HTTPS setup is incomplete. |
| **Mac 不在线，正在重试** (offline) | Wake the Mac, check its network and tunnel, and verify passwordless SSH and public port 443. |
| **服务没有运行** (service stopped) | Run `./p2s start`. If you haven’t installed a mode yet, start with [Quick start](#quick-start). |
| **Skydive 未打开** or **辅助功能** | Open Skydive in ChatGPT and check [Accessibility](#pair-your-iphone). |
| Only **完成** appears | Enable **让 Skydive 用文字答复**. A Skydive update may also change the UI or task store that `skyctl` reads. |
| No alerts or microphone | Check [voice and notification requirements](#controls). Direct mode supports keyboard dictation. |

<details>
<summary><strong>Upgrade, switch connections or uninstall</strong></summary>

The service starts at login and restarts after an exit. Use `./p2s stop`, `./p2s start` or `./p2s restart` to control it.

- **Upgrade** with `git pull --ff-only && ./p2s restart`. If the [launcher](mac/launcher/main.swift) changed, rerun the install command and check its macOS permissions.
- **Switch** with `./p2s install --lan` (removes the tunnel) or follow [relay setup](#your-own-relay). When the address changes, replace the Home Screen icon and pair again.
- **Uninstall** with `./p2s uninstall`. This removes the Mac background jobs. To remove local data, delete the support folder above and `~/Library/Logs/Phone2Skydive.log`, revoke macOS permissions and clear the phone’s website data.
- **Retire the relay** by removing `phone2skydive.conf` from `/etc/nginx/sites-enabled/` and `/etc/nginx/sites-available/`. Test and reload nginx before removing `/var/www/p2s-acme` and the certificate (`certbot delete --cert-name phone2skydive`).

</details>

## Development

The UI uses plain HTML, CSS and JavaScript. The host uses Bun’s built-in HTTP and SQLite support. Tested on macOS 27 with Bun 1.4.

<p align="center">
  <img src="docs/footprint.svg" width="100%" alt="Gzipped HTML, CSS and JavaScript on first load compared with HTML alone when both versioned assets are cached.">
</p>

The chart counts gzip response bodies from a fresh, unpaired host. Reopening assumes cached CSS and JavaScript. Headers, icons, the manifest, chat traffic and screenshots are outside this measurement.

```sh
bun test host/
bun tools/draw-docs.ts
```

Run [draw-docs.ts](tools/draw-docs.ts) to remeasure the page and redraw both sets of diagrams.

The tests run a [stand-in for Skydive](host/fake-skyctl.ts) over local sockets. They cover both connections, pairing, access checks, task recovery and push encryption. Install and relay tests use simulated system tools.

<details>
<summary><strong>Run a foreground host</strong></summary>

Use a free port and a separate data directory for local work. The example uses the real Skydive app.

```sh
P2S_DATA="$(mktemp -d)" \
  ./run.sh --lan --port 8766 --pair
```

For a foreground relay, run `./run.sh --public-url https://sky.example.com` with the default port free and the tunnel running. Reload the page after changing `web/`. Restart the host after changing `host/`. Use `bin/skyctl dump` to inspect the Accessibility tree after Skydive updates. Keep the output private.

</details>

Unofficial project, independent of OpenAI. [MIT license](LICENSE) · [简体中文](README.zh-CN.md)
