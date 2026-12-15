// skyctl: drives the official Skydive app on this Mac and reports what it does.
// Input goes through Accessibility (type into the composer, press Return, press Stop).
// Output comes from three places: the composer's accessibility tree, the local task
// store (plaintext request/title/state), and OCR of the notes Skydive draws on screen.
// It never touches the account token, the network, or the encrypted history.
import AppKit
import ApplicationServices
import SQLite3
import CoreImage
import Vision

let bundleID = "com.openai.sky.dive"
typealias AX = AXUIElement

// MARK: - Output

func emit(_ object: [String: Any]) {
  let data = try! JSONSerialization.data(
    withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
  FileHandle.standardOutput.write(data + Data([10]))
}
func finish(_ object: [String: Any], _ code: Int32 = 0) -> Never {
  emit(object)
  exit(code)
}
func fail(_ error: String, _ extra: [String: Any] = [:]) -> Never {
  var object = extra
  object["ok"] = false
  object["error"] = error
  finish(object, 1)
}

// MARK: - Accessibility

func attr(_ e: AX, _ key: String) -> AnyObject? {
  var value: CFTypeRef?
  AXUIElementCopyAttributeValue(e, key as CFString, &value)
  return value
}
func str(_ e: AX, _ key: String) -> String { attr(e, key) as? String ?? "" }
func kids(_ e: AX) -> [AX] { attr(e, "AXChildren") as? [AX] ?? [] }
func walk(_ e: AX, _ depth: Int = 0) -> [AX] {
  [e] + (depth < 16 ? kids(e).flatMap { walk($0, depth + 1) } : [])
}
func buttonName(_ e: AX) -> String {
  let description = str(e, "AXDescription")
  return description.isEmpty ? str(e, "AXTitle") : description
}
func screenLocked() -> Bool {
  (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
}
func press(_ e: AX) -> Bool { AXUIElementPerformAction(e, "AXPress" as CFString) == .success }

final class Sky {
  let proc: NSRunningApplication
  let app: AX
  var pid: pid_t { proc.processIdentifier }

  init?() {
    let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
    guard running.count == 1 else { return nil }
    proc = running[0]
    app = AXUIElementCreateApplication(proc.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 2)
  }

  func nodes() -> [AX] { (attr(app, "AXWindows") as? [AX] ?? []).flatMap { walk($0) } }

  func menuItem(_ titles: [String]) -> AX? {
    guard let bar = attr(app, "AXMenuBar") else { return nil }
    for top in kids(bar as! AX) {
      for menu in kids(top) {
        for item in kids(menu) where titles.contains(str(item, "AXTitle")) { return item }
      }
    }
    return nil
  }

  struct UI {
    var composer: AX?
    var draft = ""
    var focused = false
    var working = false
    var stopEnabled = false
    var buttons: [String] = []
    var texts: [String] = []

    /// idle: nothing running. working: Skydive is acting. active: a session is open
    /// (Stop is available) but no action is in flight, e.g. it is waiting or listening.
    var state: String { working ? "working" : (stopEnabled ? "active" : "idle") }
    var voice: String {
      if buttons.contains("Mute microphone") { return "listening" }
      if buttons.contains("Unmute microphone") { return "muted" }
      if buttons.contains("Speak to Skydive") { return "off" }
      return "unknown"
    }
  }

  func ui() -> UI {
    var ui = UI()
    for e in nodes() {
      switch str(e, "AXRole") {
      case "AXTextArea":
        if ui.composer == nil || str(e, "AXDescription") == "Instructions" {
          ui.composer = e
          ui.draft = str(e, "AXValue")
          ui.focused = attr(e, "AXFocused") as? Bool ?? false
        }
      case "AXButton":
        let name = buttonName(e)
        if !name.isEmpty { ui.buttons.append(name) }
      case "AXStaticText":
        let value = str(e, "AXValue")
        if !value.isEmpty { ui.texts.append(value) }
      case "AXUnknown":
        let label = ["AXTitle", "AXDescription", "AXValue"].map { str(e, $0) }
        if label.contains("Working") { ui.working = true }
      default: break
      }
    }
    if let stop = menuItem(["Stop Skydive", "Stop Hyperdrive"]) {
      ui.stopEnabled = attr(stop, "AXEnabled") as? Bool ?? false
    }
    return ui
  }

  func key(_ code: CGKeyCode, text: [UniChar]? = nil, flags: CGEventFlags = []) {
    for down in [true, false] {
      guard let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down) else {
        continue
      }
      event.flags = flags
      if down, let text { event.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text) }
      event.postToPid(pid)
    }
  }

  /// Select all, delete. Returns whether the composer ended up empty.
  func clear(_ field: AX) -> Bool {
    key(0, flags: .maskCommand)  // ⌘A
    usleep(80_000)
    key(51)  // delete
    usleep(150_000)
    return str(field, "AXValue").isEmpty
  }

  func type(_ text: String) {
    let units = Array(text.utf16)
    var i = 0
    while i < units.count {
      var end = min(i + 16, units.count)
      if end < units.count, (0xD800...0xDBFF).contains(units[end - 1]) { end -= 1 }  // keep surrogate pairs whole
      key(0, text: Array(units[i..<end]))
      i = end
      usleep(25_000)
    }
  }
}

// MARK: - Task store (read-only)

final class Store {
  private var db: OpaquePointer?
  let path: String

  init?() {
    let base = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
      "Library/Application Support/\(bundleID)/Tasks")
    let found = ((try? FileManager.default.contentsOfDirectory(
      at: base, includingPropertiesForKeys: nil)) ?? [])
      .map { $0.appendingPathComponent("primary.sqlite3").path }
      .filter { FileManager.default.isReadableFile(atPath: $0) }
    guard found.count == 1 else { return nil }
    path = found[0]
    guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else { return nil }
    sqlite3_busy_timeout(db, 800)
  }
  deinit { sqlite3_close(db) }

  /// Newest tasks first. Only the plaintext fields are returned.
  func tasks(limit: Int = 1, after id: Int = 0) -> [[String: Any]] {
    var statement: OpaquePointer?
    let sql = "SELECT CAST(record AS TEXT) FROM tasks WHERE id > ?1 ORDER BY id DESC LIMIT ?2"
    guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return [] }
    defer { sqlite3_finalize(statement) }
    sqlite3_bind_int64(statement, 1, Int64(id))
    sqlite3_bind_int64(statement, 2, Int64(limit))
    var rows: [[String: Any]] = []
    while sqlite3_step(statement) == SQLITE_ROW {
      guard let c = sqlite3_column_text(statement, 0),
        let record = try? JSONSerialization.jsonObject(with: Data(String(cString: c).utf8))
          as? [String: Any]
      else { continue }
      var row: [String: Any] = [:]
      for k in ["id", "state", "reason", "title", "request", "hidden", "source", "created", "changed"] {
        if let v = record[k], !(v is NSNull) { row[k] = v }
      }
      rows.append(row)
    }
    return rows
  }
  func maxID() -> Int { tasks().first?["id"] as? Int ?? 0 }
}

// MARK: - Screen

/// Everything here shells out to /usr/sbin/screencapture. ScreenCaptureKit's one-shot
/// capture never returns in a process without an app run loop, and a helper that can
/// hang is worse than one that costs an extra 100 ms.
enum Shot {
  static let scratch: URL = {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("skyctl-\(getuid())")
    try? FileManager.default.createDirectory(
      at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    return dir
  }()

  static func capture(_ options: [String]) -> Data? {
    let url = scratch.appendingPathComponent(UUID().uuidString + ".png")
    defer { try? FileManager.default.removeItem(at: url) }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    process.arguments = ["-x"] + options + [url.path]
    process.standardError = FileHandle.nullDevice
    guard (try? process.run()) != nil else { return nil }
    let deadline = Date().addingTimeInterval(6)
    while process.isRunning, Date() < deadline { usleep(20_000) }
    if process.isRunning {
      process.terminate()
      return nil
    }
    return process.terminationStatus == 0 ? try? Data(contentsOf: url) : nil
  }

  /// The main display as the user sees it, Skydive's cursor and notes included.
  static func display(maxSide: Int, quality: Double = 0.72, to path: String) -> (width: Int, height: Int)? {
    guard let data = capture(["-m", "-C"]),
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceThumbnailMaxPixelSize: maxSide,
        ] as CFDictionary)
    else { return nil }
    let type = path.hasSuffix(".png") ? "public.png" : "public.jpeg"
    guard
      let dest = CGImageDestinationCreateWithURL(
        URL(fileURLWithPath: path) as CFURL, type as CFString, 1, nil)
    else { return nil }
    CGImageDestinationAddImage(
      dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(dest) ? (image.width, image.height) : nil
  }

  /// Skydive draws its notes on transparent, display-sized windows above everything
  /// else. Its composer panels are much smaller and are skipped.
  static func overlayWindows(pid: pid_t) -> [CGWindowID] {
    let displays = NSScreen.screens.map { screen -> CGRect in
      let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
      return id.map(CGDisplayBounds) ?? .zero
    }
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], 0) as? [[String: Any]] ?? []
    return windows.compactMap { w in
      guard w["kCGWindowOwnerPID"] as? Int32 == pid, (w["kCGWindowLayer"] as? Int ?? 0) > 0,
        let number = w["kCGWindowNumber"] as? Int, let b = w["kCGWindowBounds"] as? NSDictionary,
        let frame = CGRect(dictionaryRepresentation: b),
        displays.contains(where: { d in
          let hit = d.intersection(frame)
          return hit.width >= 0.85 * d.width && hit.height >= 0.85 * d.height
        })
      else { return nil }
      return CGWindowID(number)
    }
  }

  /// A lone overlay window is transparent wherever Skydive drew nothing. Mid-gray
  /// behind it keeps both dark-on-light and light-on-dark notes readable.
  static func flattened(_ data: Data) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      let context = CGContext(
        data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return nil }
    let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    context.setFillColor(CGColor(gray: 0.5, alpha: 1))
    context.fill(rect)
    context.draw(image, in: rect)
    return context.makeImage()
  }
}

/// Text Skydive has drawn on screen, one entry per note, top to bottom.
final class NoteReader {
  private var lastHash = 0
  private var lastNotes: [String] = []

  func read(pid: pid_t, saveTo dir: String? = nil) -> [String] {
    let captures = Shot.overlayWindows(pid: pid).compactMap { Shot.capture(["-o", "-l\($0)"]) }
    var hasher = Hasher()
    captures.forEach { hasher.combine($0) }
    let hash = hasher.finalize()
    if hash == lastHash, dir == nil { return lastNotes }  // nothing redrawn: skip the OCR pass
    var notes: [String] = []
    for (index, data) in captures.enumerated() {
      guard let image = Shot.flattened(data) else { continue }
      if let dir { try? data.write(to: URL(fileURLWithPath: "\(dir)/overlay-\(index).png")) }
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.recognitionLanguages = ["zh-Hans", "en-US"]
      request.usesLanguageCorrection = true
      guard (try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])) != nil
      else { continue }
      // Vision's boxes have their origin at the bottom-left; sort top to bottom.
      let lines = (request.results ?? []).compactMap { obs -> (text: String, box: CGRect)? in
        guard let best = obs.topCandidates(1).first, best.confidence > 0.3 else { return nil }
        return (best.string, obs.boundingBox)
      }.sorted { $0.box.maxY > $1.box.maxY }
      // A wrapped note comes back as several lines stacked closely with overlapping
      // horizontal extent; stitch those back into one note.
      var previous: CGRect?
      for line in lines {
        if let p = previous, p.minY - line.box.maxY < 0.9 * line.box.height,
          line.box.minX < p.maxX, p.minX < line.box.maxX, var tail = notes.popLast()
        {
          let cjk = tail.unicodeScalars.last.map { $0.value > 0x2E80 } ?? false
          tail += (cjk ? "" : " ") + line.text
          notes.append(tail)
        } else {
          notes.append(line.text)
        }
        previous = line.box
      }
    }
    lastHash = hash
    lastNotes = notes
    return notes
  }
}

// MARK: - Commands

/// Prompt buttons a remote user may press. Everything else stays out of reach.
let pressable = ["Continue", "Retry"]

let args = Array(CommandLine.arguments.dropFirst())
let command = args.first ?? "help"

func option(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

if ["help", "-h", "--help"].contains(command) {
  finish([
    "usage": [
      "status": "permissions, session state, newest task",
      "send TEXT [--replace]": "type TEXT into the composer and submit it; --replace discards an unsent draft",
      "stop": "stop the current task",
      "press NAME": "press one of Skydive's own prompt buttons (\(pressable.joined(separator: ", ")))",
      "qr TEXT PATH": "write TEXT as a QR code PNG",
      "watch [--interval MS] [--notes]": "one JSON line per change, until killed",
      "notes": "OCR the text Skydive has drawn on screen",
      "shot PATH [--max PIXELS] [--quality 0-1]": "save the main display as JPEG or PNG",
      "tasks [--limit N] [--after ID]": "plaintext fields of recent tasks",
      "dump": "accessibility tree, for when the app's UI changes",
    ]
  ])
}

if command == "tasks" {
  guard let store = Store() else { fail("task_store_unavailable") }
  finish([
    "ok": true,
    "tasks": store.tasks(
      limit: Int(option("--limit") ?? "") ?? 10, after: Int(option("--after") ?? "") ?? 0),
  ])
}

if command == "qr" {
  guard args.count == 3, let filter = CIFilter(name: "CIQRCodeGenerator") else { fail("usage: qr TEXT PATH") }
  filter.setValue(Data(args[1].utf8), forKey: "inputMessage")
  filter.setValue("M", forKey: "inputCorrectionLevel")
  guard let code = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)) else {
    fail("qr_failed")
  }
  let padded = code.extent.insetBy(dx: -48, dy: -48)  // scanners need the white margin
  guard
    let image = CIContext().createCGImage(
      code.composited(over: CIImage(color: .white).cropped(to: padded)), from: padded),
    let dest = CGImageDestinationCreateWithURL(
      URL(fileURLWithPath: args[2]) as CFURL, "public.png" as CFString, 1, nil)
  else { fail("qr_failed") }
  CGImageDestinationAddImage(dest, image, nil)
  guard CGImageDestinationFinalize(dest) else { fail("write_failed") }
  finish(["ok": true, "path": args[2]])
}

if command == "shot" {
  guard args.count >= 2 else { fail("usage: shot PATH [--max PIXELS]") }
  guard CGPreflightScreenCaptureAccess() else { fail("screen_recording_denied") }
  guard
    let size = Shot.display(
      maxSide: Int(option("--max") ?? "") ?? 1600, quality: Double(option("--quality") ?? "") ?? 0.72,
      to: args[1])
  else {
    fail("capture_failed")
  }
  finish(["ok": true, "path": args[1], "width": size.width, "height": size.height])
}

guard AXIsProcessTrusted() else { fail("accessibility_denied") }
guard let sky = Sky() else {
  let count = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).count
  fail(count == 0 ? "skydive_not_running" : "multiple_skydive_instances")
}
let store = Store()

func snapshot(_ ui: Sky.UI) -> [String: Any] {
  var object: [String: Any] = [
    "state": ui.state, "voice": ui.voice, "composer": ui.composer != nil,
    "draft": ui.draft, "texts": ui.texts, "buttons": ui.buttons, "locked": screenLocked(),
  ]
  if let task = store?.tasks().first { object["task"] = task }
  return object
}

switch command {
case "status":
  var object = snapshot(sky.ui())
  object["ok"] = true
  object["screen_recording"] = CGPreflightScreenCaptureAccess()
  object["task_store"] = store != nil
  finish(object)

case "dump":
  func line(_ e: AX, _ depth: Int) {
    var parts = [String(repeating: "  ", count: depth) + str(e, "AXRole")]
    for k in ["AXSubrole", "AXTitle", "AXDescription", "AXIdentifier", "AXPlaceholderValue"] {
      let v = str(e, k)
      if !v.isEmpty { parts.append("\(k.dropFirst(2))=\"\(v.prefix(80))\"") }
    }
    if let v = attr(e, "AXValue") { parts.append("Value=\"\(String(describing: v).prefix(120))\"") }
    if attr(e, "AXEnabled") as? Bool == false { parts.append("[disabled]") }
    print(parts.joined(separator: " "))
    if depth < 16 { for c in kids(e) { line(c, depth + 1) } }
  }
  for w in attr(sky.app, "AXWindows") as? [AX] ?? [] { line(w, 0) }
  if let bar = attr(sky.app, "AXMenuBar") {
    for top in kids(bar as! AX).dropFirst() { line(top, 0) }
  }
  exit(0)

case "notes":
  guard CGPreflightScreenCaptureAccess() else { fail("screen_recording_denied") }
  finish([
    "ok": true, "windows": Shot.overlayWindows(pid: sky.pid).count,
    "notes": NoteReader().read(pid: sky.pid, saveTo: option("--save")),
  ])

case "stop":
  guard sky.ui().state != "idle" else { finish(["ok": false, "error": "nothing_to_stop"], 2) }
  if let button = sky.nodes().first(where: {
    str($0, "AXRole") == "AXButton" && str($0, "AXDescription") == "Stop Skydive"
  }), attr(button, "AXEnabled") as? Bool != false, press(button) {
    usleep(400_000)
    finish(["ok": true, "via": "button", "state": sky.ui().state])
  }
  guard let item = sky.menuItem(["Stop Skydive", "Stop Hyperdrive"]),
    attr(item, "AXEnabled") as? Bool == true, press(item)
  else { finish(["ok": false, "error": "nothing_to_stop", "state": sky.ui().state], 2) }
  usleep(400_000)
  finish(["ok": true, "via": "menu", "state": sky.ui().state])

case "press":
  guard args.count == 2, pressable.contains(args[1]) else {
    fail("not_pressable", ["pressable": pressable])
  }
  guard let button = sky.nodes().first(where: {
    str($0, "AXRole") == "AXButton" && buttonName($0) == args[1]
  }), press(button)
  else { fail("button_not_found") }
  finish(["ok": true, "pressed": args[1]])

case "send":
  guard args.count == 2 || (args.count == 3 && args[2] == "--replace") else {
    fail("usage: send TEXT [--replace]")
  }
  // Return submits, so a message is always one line.
  let text = args[1].components(separatedBy: .newlines).map {
    $0.trimmingCharacters(in: .whitespaces)
  }.filter { !$0.isEmpty }.joined(separator: " ")
  guard !text.isEmpty, text.utf16.count <= 2000,
    text.rangeOfCharacter(from: .controlCharacters) == nil
  else { fail("bad_text") }

  var ui = sky.ui()
  if ui.composer == nil {
    if let expand = sky.nodes().first(where: { str($0, "AXDescription") == "Expand voice input" }) {
      _ = press(expand)
    } else if let show = sky.menuItem(["Show Composer"]) {
      _ = press(show)
    }
    for _ in 0..<40 where sky.ui().composer == nil { usleep(100_000) }
    usleep(300_000)
    ui = sky.ui()
  }
  guard let field = ui.composer else { fail("composer_unavailable") }
  if !ui.focused {
    AXUIElementSetAttributeValue(field, "AXFocused" as CFString, kCFBooleanTrue)
    usleep(150_000)
  }
  if !ui.draft.isEmpty {
    // Someone's unsent draft. Only overwrite it when told to.
    guard args.count == 3, sky.clear(field) else { fail("draft_present", ["draft": ui.draft]) }
  }
  let before = store?.maxID() ?? 0
  // Keystrokes can go astray when someone is using the Mac at the same moment. Check
  // what actually landed, and type it once more before giving up.
  for attempt in 0..<2 {
    sky.type(text)
    usleep(250_000)
    if str(field, "AXValue") == text { break }
    let draft = str(field, "AXValue")
    _ = sky.clear(field)
    if attempt == 1 { fail("draft_mismatch", ["draft": draft]) }
    AXUIElementSetAttributeValue(field, "AXFocused" as CFString, kCFBooleanTrue)
    usleep(300_000)
  }

  // Submitted means the composer emptied. If Return did not land because Skydive is
  // not the key app, bring it forward once and try again; never press Return on a
  // field that no longer holds exactly this text.
  var activated = false
  for attempt in 0..<2 {
    if attempt == 1 {
      sky.proc.activate(options: [])
      activated = true
      usleep(350_000)
      AXUIElementSetAttributeValue(field, "AXFocused" as CFString, kCFBooleanTrue)
      usleep(150_000)
      guard str(field, "AXValue") == text else { break }
    }
    sky.key(36)
    for _ in 0..<25 {
      usleep(100_000)
      if str(field, "AXValue").isEmpty {
        // The store row shows up seconds later; `after_task` lets the caller match it.
        var result: [String: Any] = [
          "ok": true, "text": text, "activated": activated, "after_task": before,
        ]
        result["state"] = sky.ui().state
        finish(result)
      }
    }
  }
  if str(field, "AXValue") == text { _ = sky.clear(field) }
  fail("not_submitted")

case "watch":
  let interval = UInt32(max(150, Int(option("--interval") ?? "") ?? 400)) * 1000
  let withNotes = args.contains("--notes") && CGPreflightScreenCaptureAccess()
  let reader = NoteReader()
  let every = max(1, Int(700_000 / interval))  // capture the overlay about every 0.7 s
  var notes: [String] = []
  var last = ""
  var tick = 0
  let parent = getppid()
  while getppid() == parent {  // an orphaned watcher would poll forever
    var object = snapshot(sky.ui())
    object["screen"] = withNotes
    if withNotes {
      if tick % every == 0 { notes = reader.read(pid: sky.pid) }
      object["notes"] = notes
    }
    let encoded = String(
      decoding: try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
      as: UTF8.self)
    if encoded != last {
      last = encoded
      object["ts"] = (Date().timeIntervalSince1970 * 1000).rounded() / 1000
      emit(object)
    }
    tick += 1
    usleep(interval)
    if NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).isEmpty {
      finish(["ok": false, "error": "skydive_not_running"], 1)
    }
  }

default:
  fail("unknown_command", ["command": command])
}
