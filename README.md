<h1 align="center">
  <img src="docs/hero.svg" width="100%" alt="Phone2Skydive · Text Skydive on your Mac from your iPhone">
</h1>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  &nbsp; / &nbsp;
  <a href="#quick-start">Setup</a> · <a href="#pair-your-iphone">Pair</a> · <a href="#troubleshooting">Help</a>
</p>

<p align="center">
  <a href="https://phone2skydive.shouyulove.cn/">Interactive demo</a> ·
  <a href="https://phone2skydive.shouyulove.cn/demo.mp4">29-second walkthrough</a> ·
  <a href="https://github.com/tuzengji/Phone2Skydive/releases/tag/v0.1.0-beta">Mac beta</a>
</p>

With **Phone2Skydive**, you can ask Skydive to organize your Mac’s desktop from your iPhone. Follow its progress, answer questions or stop the task in Safari. You get text replies and, if you opt in, one screenshot at the end. There’s no video stream.

## Quick start

First, check [Skydive availability](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac) in the ChatGPT Mac app. You need a supported account and macOS 26 or later. Keep your Mac awake and unlocked. The demo and video use simulated tasks.

**Upgrading from the original build** requires pairing each browser again. The old shared key no longer signs in a phone.

### Menu bar app

1. [Download the Apple silicon beta](https://github.com/tuzengji/Phone2Skydive/releases/tag/v0.1.0-beta). Check the SHA-256 file and drag the app to Applications. It includes Bun and the Mac helper.
2. On a trusted Wi-Fi network, choose **Start & pair**. Direct HTTP exposes chats and device credentials to anyone who can read the traffic.
3. Allow Accessibility and [pair your phone](#pair-your-iphone). Use the paper plane menu to manage devices, pause commands or enable launch at login. Quitting stops a host that the menu app started. An existing CLI service runs independently.

The DMG is ad hoc signed and **not notarized by Apple**. macOS may block it. The source installation below is also available.

### Source installation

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

Use a private network where devices can reach each other. Anyone who can capture this HTTP traffic can read your chat and device credentials.

```sh
./p2s install --lan
```

Connect the iPhone to the Mac’s Wi-Fi, then [pair your iPhone](#pair-your-iphone). Run `./p2s status` to see `http://<Mac>.local:8765` and any fallback IP addresses. The phone reconnects when you return to the network.

### Your own relay

Choose a server you trust. **The relay can read requests** because it terminates HTTPS.

- Point your domain at a Debian or Ubuntu server with nginx, Certbot and ports 80 and 443 open.
- Replace `sky.example.com` with your domain and `my-server` with an SSH alias that logs in as root without prompting.
- Reserve port `18765` on the server. The tunnel retries if another service owns that port. It leaves the other service running.

```sh
./p2s relay sky.example.com my-server
./p2s install --public-url https://sky.example.com
./p2s tunnel my-server
```

Run `relay` once for nginx and the certificate. The Mac opens the tunnel, so your home router needs no port forwarding.

## Pair your iPhone

On the Mac, open **System Settings → Privacy & Security → Accessibility** and enable **Phone2Skydive**. You can decline Screen & System Audio Recording unless you want screenshots.

Choose **Pair iPhone** in the Mac menu or run `./p2s pair` in the source folder.

<p align="center">
  <img src="docs/pairing.svg" width="100%" alt="Run ./p2s pair on the Mac, scan the QR code with Camera and choose Add to Home Screen in Safari.">
</p>

1. Scan the QR code with Camera and open the link in Safari.
2. Tap **Share → Add to Home Screen**, then open **Phone2Sky** from the new icon.
3. If you see **Pair this phone**, enter the six digits from the Mac. Use this step to reconnect an existing icon.

The QR ticket and six-digit code each work once within **5 minutes**. Five wrong guesses invalidate both. Choose Pair again for a fresh code.

**Try sending “List the apps open on my Mac.”** The phone and Mac menu follow your system language, with English as the fallback. Switch between English and Simplified Chinese from either interface. Set `P2S_LANG=en` or `P2S_LANG=zh` for the CLI.

## Controls

<p align="center">
  <img src="docs/controls.svg" width="100%" alt="The microphone fills a draft. The arrow sends it. During a task, an empty input reveals the square Stop button.">
</p>

- Tap the **microphone** and speak. Pause or tap again to finish, then edit and send. Dictation stops after 60 seconds or when you type, send or leave the app.
- Send a **follow-up** while Skydive works. Use **Continue** or **Retry** when Skydive offers them.
- Tap the **square** to stop the task. It appears when the input is empty. To pause new instructions, turn on **Pause remote control** in settings.

<p align="center">
  <img src="docs/chat.png" width="36%" alt="Example chat with a clarification request, a follow-up and a running task">
  &nbsp;&nbsp;
  <img src="docs/settings.png" width="36%" alt="Settings for notifications, screenshots, text replies, wake, pause and disconnect">
</p>

The screenshots show sample conversations. Tap the sliders at the top right for settings. Changes sync with the Mac. Each phone controls its own notifications.

<details>
<summary><strong>Phone labels and Mac commands</strong></summary>

| Phone | Purpose | Mac |
|---|---|---|
| Notify me when finished | Notify this phone | Phone only |
| Screenshot after each task | Capture the main display at the end of a task | `./p2s set view on\|off` |
| Ask for text replies | Ask for a text reply | `./p2s set hint on\|off` |
| Keep Mac awake | Keep the Mac awake | `./p2s set awake on\|off` |
| Pause remote control | Pause new messages | `./p2s pause` · `./p2s resume` |
| Clear chat history | Delete chat and saved screenshots on the Mac | `./p2s clear` |
| Sign out this device | Remove this session | `./p2s devices` then `./p2s revoke ID` |
| Mac only | Revoke all phones | `./p2s disconnect` |
| Pair | Pair a phone | `./p2s pair` |

Use `./p2s set hint-text "your wording"` to customize the instruction appended to each message. Restore it with `./p2s set hint-text default`. The default asks for `Reply:` before an answer or `Request:` before a request in English.

</details>

<details>
<summary><strong>Voice and notification requirements</strong></summary>

The in-page microphone needs HTTPS, permission and browser support for [speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). The app uses your browser language and prefers on-device recognition when available. The browser may send audio to its provider. Phone2Skydive sends only the text you submit to the Mac. It does not record or relay audio.

If the microphone is unavailable, use the keyboard’s dictation key. Check **Settings → General → Keyboard → Enable Dictation** on iPhone.

For [Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), use the HTTPS relay on iOS 16.4 or later. Open the Home Screen app, switch on **Notify me when finished** and allow notifications. The Mac sends an encrypted notification when a task ends while the chat is in the background. The preview can include reply text.

In-page dictation and notification delivery still need verification on a physical iPhone.

</details>

## The message path

<p align="center">
  <img src="docs/roundtrip.svg" width="100%" alt="iPhone sends text to the Mac. The host types it into Skydive with skyctl, reads the task title and streams the reply back.">
</p>

**Experimental integration.** The [Mac host](host/server.ts) uses [skyctl](mac/skyctl/main.swift) and macOS Accessibility to type your message into Skydive. By default it asks Skydive to put a short answer or a request in the task title. The host reads the local task store and streams updates to the [chat page](web/app.js). Text replies work without screen recording.

- Each message can contain up to 1,500 UTF-16 code units.
- A missing title produces a warning. A plain task title may describe the task without confirming its outcome.
- After a restart, the host resumes tracking a saved task less than 30 minutes old. If the outcome is uncertain, **check the Mac before resending**.

### Privacy and access

- **Pair only devices you trust.** Paired browsers can send commands to the unlocked Mac, change settings and read history. Keep a person at the Mac for important actions.
- **Each browser has its own session.** A one-use QR ticket or numeric code sets an HttpOnly cookie. The Home Screen start URL is `/`. The Mac stores a digest of each device secret. Safari and the Home Screen app may have separate entries.
- **Revoke access** from the Mac menu or via `./p2s devices` and `./p2s revoke ID`. Run `./p2s disconnect` to invalidate all device sessions.
- The Mac stores the local administration key, settings, chat database and up to 100 screenshots in `~/Library/Application Support/Phone2Skydive/`. The current tab keeps your draft in session storage. Signing out leaves history on the Mac.

## Troubleshooting

Start with `./p2s status` and `./p2s logs`. In relay mode, both `host` and `tunnel` should show `running`.

| Symptom | Next step |
|---|---|
| Safari can’t open the `.local` link | Try the IP address from `./p2s status` and enter the pairing code. If an old IP changed, add the new link to your Home Screen. |
| IP fails or the page says `Forbidden` | Check guest Wi-Fi isolation, VPN routing and Mac firewall access for Bun. Direct mode accepts local subnets. Use the relay outside them. |
| `no certificate` during relay setup | Check DNS and inbound port 80, then rerun `./p2s relay sky.example.com my-server`. HTTPS setup is incomplete. |
| **Mac offline** | Wake the Mac, check its network and tunnel, and verify passwordless SSH and public port 443. |
| **Host unavailable** | Run `./p2s start`. If you haven’t installed a mode yet, start with [Quick start](#quick-start). |
| **Open Skydive** or **Accessibility** | Open Skydive in ChatGPT and check [Accessibility](#pair-your-iphone). |
| No reply or only a title | Enable **Ask for text replies**. A Skydive update may also change the UI or task store that `skyctl` reads. |
| No alerts or microphone | Check [voice and notification requirements](#controls). Direct mode supports keyboard dictation. |

<details>
<summary><strong>Upgrade, switch connections or uninstall</strong></summary>

For the DMG, quit and replace the app to upgrade. To remove it, turn off Open at login, quit and remove it from Applications.

The CLI service starts at login and restarts after an exit. Use `./p2s stop`, `./p2s start` or `./p2s restart` to control it.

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
./scripts/package.sh   # Apple silicon Mac, local ad hoc build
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

Unofficial project, independent of OpenAI. [Release notes](CHANGELOG.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · [简体中文](README.zh-CN.md)
