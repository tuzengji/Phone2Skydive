// Standalone menu app, or a local control panel for an existing ./p2s service.
import AppKit
import ApplicationServices
import CoreImage
import ServiceManagement

typealias Object = [String:Any]
let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
  .appendingPathComponent("Phone2Skydive")
let base = URL(string: "http://127.0.0.1:8765/")!
let resources = Bundle.main.resourceURL!
let repository = "https://github.com/tuzengji/Phone2Skydive"
let defaults = UserDefaults.standard
var chinese = defaults.string(forKey: "language").map { $0 == "zh" } ?? (Locale.preferredLanguages.first?.hasPrefix("zh") ?? false)
func t(_ en:String, _ zh:String) -> String { chinese ? zh : en }

func api(_ path: String, _ body: Object? = nil) async -> Object? {
  guard let key = try? String(contentsOf: support.appendingPathComponent("token"), encoding:.utf8)
    .trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty else { return nil }
  var req = URLRequest(url: base.appendingPathComponent("api/" + path), cachePolicy:.reloadIgnoringLocalCacheData, timeoutInterval:3)
  req.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
  if let body {
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField:"Content-Type")
    req.httpBody = try? JSONSerialization.data(withJSONObject:body)
  }
  guard let (data, response) = try? await URLSession.shared.data(for:req),
        (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
  return (try? JSONSerialization.jsonObject(with:data)) as? Object
}

@MainActor
final class MenuApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
  let bar = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
  let menu = NSMenu()
  var child: Process?
  var state: Object?
  var devices = [Object]()
  var pairWindow: NSWindow?
  var expiry: Timer?
  var quitting = false
  var updating = false

  func applicationDidFinishLaunching(_ note:Notification) {
    if NSRunningApplication.runningApplications(withBundleIdentifier:Bundle.main.bundleIdentifier!).count > 1 {
      NSApp.terminate(nil)
      return
    }
    bar.button?.image = NSImage(systemSymbolName:"paperplane.circle.fill",accessibilityDescription:"Phone2Skydive")
    bar.button?.toolTip = "Phone2Skydive"
    menu.delegate = self
    bar.menu = menu
    refresh(first:true)
    Timer.scheduledTimer(withTimeInterval:8, repeats:true) { [weak self] _ in
      Task { @MainActor in self?.refresh() }
    }
  }
  func refresh(first:Bool = false) {
    if updating { return }
    updating = true
    Task {
      state = await api("status")
      devices = (await api("devices"))?["devices"] as? [Object] ?? []
      bar.button?.appearsDisabled = state == nil
      updating = false
      if first {
        if state == nil { start() }
        else { bar.button?.toolTip = t("Phone2Skydive · Existing host", "Phone2Skydive · 已连接后台服务") }
      }
    }
  }
  @discardableResult
  func alert(_ title:String, _ message:String = "", ok:String? = nil) -> Bool {
    let dialog = NSAlert()
    dialog.messageText = title
    dialog.informativeText = message
    dialog.addButton(withTitle:ok ?? t("OK","好"))
    if ok != nil { dialog.addButton(withTitle:t("Cancel","取消")) }
    NSApp.activate(ignoringOtherApps:true)
    return dialog.runModal() == .alertFirstButtonReturn
  }
  @objc func start() {
    guard child == nil, state == nil else { return }
    let allowed = alert(t("Connect over trusted Wi-Fi", "通过可信 Wi-Fi 连接"),
      t("Only start on a trusted network. Local HTTP carries messages and device credentials in plain text. A paired phone can control your unlocked Mac. Quit this app to stop its service.",
        "仅在可信网络启用。直连用明文 HTTP 传输消息和设备凭证，配对手机可操控已解锁的 Mac。退出应用可停止本应用启动的服务。"),
      ok:t("Start & pair","启动并配对"))
    guard allowed else { return }
    let proc = Process()
    let bin = Bundle.main.executableURL!.deletingLastPathComponent()
    proc.executableURL = bin.appendingPathComponent("bun")
    proc.currentDirectoryURL = resources
    proc.arguments = ["run",resources.appendingPathComponent("host/server.ts").path,"--lan","--awake"]
    proc.environment = ["PATH":"/usr/bin:/bin:/usr/sbin:/sbin","HOME":NSHomeDirectory(),
      "P2S_SKYCTL":bin.appendingPathComponent("skyctl").path,"BUN_CONFIG_NO_INSTALL":"1"]
    proc.standardOutput = FileHandle.nullDevice
    proc.standardError = FileHandle.nullDevice
    proc.terminationHandler = { [weak self] _ in
      Task { @MainActor in
        guard let self, !self.quitting else { return }
        self.child = nil
        self.refresh()
        self.alert(t("The service stopped.", "服务已停止。"), t("Check whether port 8765 is already in use.", "请检查端口 8765 是否已被占用。"))
      }
    }
    do { try proc.run(); child = proc } catch { alert(error.localizedDescription); return }
    Task {
      for _ in 0..<32 {
        try? await Task.sleep(nanoseconds:200_000_000)
        guard proc.isRunning else { return }
        if let s = await api("status") {
          state = s
          if !AXIsProcessTrusted() { permissions() }
          pair()
          return
        }
      }
      alert(t("Still starting. Try Pair from the menu.", "正在启动，请稍后在菜单里配对。"))
    }
  }
  @objc func screenPermission() { _ = CGRequestScreenCaptureAccess() }
  @objc func permissions() {
    if !AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String:true] as CFDictionary) {
      NSWorkspace.shared.open(URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
  }
  @objc func pair() {
    Task {
      guard let offer = await api("pair-code", [:]), let code = offer["code"] as? String,
        let url = offer["url"] as? String, offer["link"] as? String != "local",
        let filter = CIFilter(name:"CIQRCodeGenerator") else {
        alert(t("Pairing unavailable. Check the host and connection mode.", "无法配对，请检查服务和连接方式。"))
        return
      }
      filter.setValue(Data(url.utf8),forKey:"inputMessage")
      filter.setValue("M",forKey:"inputCorrectionLevel")
      guard let image = filter.outputImage?.transformed(by:CGAffineTransform(scaleX:12,y:12)) else { return }
      let area = image.extent.insetBy(dx:-48,dy:-48)
      guard let qr = CIContext().createCGImage(image.composited(over:CIImage(color:.white)),from:area) else { return }
      pairWindow?.close()
      expiry?.invalidate()
      let panel = NSWindow(contentRect:NSMakeRect(0,0,408,530), styleMask:[.titled,.closable], backing:.buffered, defer:false)
      panel.isReleasedWhenClosed = false
      panel.isRestorable = false
      panel.title = "Phone2Skydive"
      @MainActor func label(_ str:String, _ y:Int, _ size:CGFloat, _ bold:Bool = false) {
        let field = NSTextField(labelWithString:str)
        field.alignment = .center
        field.font = bold ? .boldSystemFont(ofSize:size) : .systemFont(ofSize:size)
        field.frame = NSMakeRect(8,CGFloat(y),392,ceil(size * 1.45))
        panel.contentView!.addSubview(field)
      }
      label(t("Scan with your iPhone camera","用 iPhone 相机扫码"),480,21,true)
      label(t("Open in Safari, then add to Home Screen.","在 Safari 里打开，再添加到主屏幕。"),450,14)
      let view = NSImageView(frame:NSMakeRect(62,155,284,284))
      view.image = NSImage(cgImage:qr,size:NSMakeSize(284,284))
      panel.contentView!.addSubview(view)
      label(t("Already on your Home Screen? Enter this code.","已有主屏幕图标时，输入下方配对码。"),123,14)
      label(code,68,39,true)
      label(t("Both expire in five minutes.","两种方式均在五分钟后失效。"),44,13)
      if let addr = (offer["also"] as? [String])?.first { label(addr,17,13) }
      panel.center()
      panel.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps:true)
      pairWindow = panel
      expiry = Timer.scheduledTimer(withTimeInterval:299,repeats:false) { [weak panel] _ in
        Task { @MainActor in panel?.close() }
      }
    }
  }
  @objc func setOption(_ sender:NSMenuItem) {
    guard let key = sender.representedObject as? String else { return }
    let value = sender.state != .on
    if key == "view" && value && child != nil && !CGPreflightScreenCaptureAccess() && !CGRequestScreenCaptureAccess() { return }
    Task {
      if await api("settings", [key:value]) == nil { alert(t("Could not save settings.", "设置未保存。")) }
      refresh()
    }
  }
  @objc func revoke(_ sender:NSMenuItem) {
    guard let id = sender.representedObject as? String,
      alert(sender.title, t("The device will need a new code.", "此设备将需要重新配对。"), ok:t("Revoke","撤销")) else { return }
    Task {
      if await api("revoke",["id":id]) == nil { alert(t("Could not revoke this device.", "撤销失败。")) }
      refresh()
    }
  }
  @objc func toggleLanguage() { chinese.toggle(); defaults.set(chinese ? "zh":"en", forKey:"language") }
  @objc func toggleLogin() {
    do {
      if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() }
      else { try SMAppService.mainApp.register() }
    } catch { alert(error.localizedDescription) }
  }
  @objc func help() { NSWorkspace.shared.open(URL(string:repository + (chinese ? "/blob/main/README.zh-CN.md" : ""))!) }
  @objc func updates() { NSWorkspace.shared.open(URL(string:repository + "/releases")!) }
  @objc func quit() { NSApp.terminate(nil) }
  func applicationWillTerminate(_ n:Notification) { quitting = true; if let child, child.isRunning { child.terminate() } }
  func menuNeedsUpdate(_ menu:NSMenu) {
    menu.removeAllItems()
    @MainActor @discardableResult func item(_ title:String, _ action:Selector? = nil, value:Any? = nil) -> NSMenuItem {
      let row = NSMenuItem(title:title, action:action, keyEquivalent:"")
      row.target = self
      row.representedObject = value
      menu.addItem(row)
      return row
    }
    item("Phone2Skydive · β")
    if let state {
      let sky = state["sky"] as? Object ?? [:]
      let label = sky["online"] as? Bool != true ? t("Open Skydive", "请打开 Skydive") :
        sky["locked"] as? Bool == true ? t("Unlock your Mac","请解锁 Mac") :
        state["working"] as? Bool == true ? t("Working","执行中") : t("Ready","就绪")
      item(label + " · " + (state["link"] as? String == "relay" ? t("HTTPS relay","HTTPS 中转") : t("Same Wi-Fi","Wi-Fi 直连")))
      item(t("Pair iPhone…","配对 iPhone…"),#selector(pair))
      let list = NSMenu()
      for d in devices {
        guard let id = d["id"] as? String, let name = d["name"] as? String else {continue}
        let stamp = Date(timeIntervalSince1970:(d["pairedAt"] as? Double ?? 0)/1000)
        let status = (d["online"] as? Bool == true ? "● " : "○ ") + name
        let row = NSMenuItem(title:"\(status) · \(stamp.formatted(date:.abbreviated,time:.shortened)) · \(id.suffix(4))",action:#selector(revoke(_:)),keyEquivalent:"")
        row.target = self; row.representedObject = id; list.addItem(row)
      }
      let deviceItem = item(t("Revoke device","撤销设备授权") + " (\(devices.count))")
      if list.items.count > 0 { deviceItem.submenu = list }
      menu.addItem(.separator())
      let settings = state["settings"] as? Object ?? [:]
      for (key,label) in [("paused",t("Pause commands","暂停远程指令")),("awake",t("Keep Mac awake","保持唤醒")),("view",t("Screenshot after each task","每次任务结束后截图")),("hint",t("Ask for text replies","请求文字答复"))] {
        item(label,#selector(setOption(_:)),value:key).state = settings[key] as? Bool == true ? .on : .off
      }
    } else if child == nil { item(t("Start on Wi-Fi…","启动 Wi-Fi 直连…"),#selector(start)) }
    menu.addItem(.separator())
    if child != nil && !CGPreflightScreenCaptureAccess() {
      item(t("Allow screenshots…", "授权截图…"),#selector(screenPermission))
    }
    if child != nil && !AXIsProcessTrusted() { item(t("Allow Accessibility…","开启辅助功能权限…"),#selector(permissions)) }
    item(t("Open at login","登录时打开"),#selector(toggleLogin)).state = SMAppService.mainApp.status == .enabled ? .on : .off
    item(t("简体中文","English"),#selector(toggleLanguage))
    item(t("Setup guide","安装指南"),#selector(help))
    item(t("Check releases","查看新版本"),#selector(updates))
    menu.addItem(.separator())
    item(t("Quit Phone2Skydive","退出 Phone2Skydive"),#selector(quit)).keyEquivalent = "q"
    refresh()
  }
}

MainActor.assumeIsolated {
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = MenuApp()
app.delegate = controller
app.run()
}
