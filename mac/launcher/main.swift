// The executable inside Phone2Skydive.app. launchd starts it, it starts the host and
// stays its parent. macOS grants Accessibility and Screen Recording per app, and charges
// a background job's use to the program launchd started, so that program has to be an
// app the user can find and switch on in System Settings. Keep this file small: its
// signature changes when it is rebuilt, and the grants have to be given again.
import AppKit
import ApplicationServices

let args = Array(CommandLine.arguments.dropFirst())
let trusted = AXIsProcessTrustedWithOptions(
  [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
let screen = CGPreflightScreenCaptureAccess()
FileHandle.standardError.write(Data("permissions: accessibility=\(trusted) screen_recording=\(screen)\n".utf8))
let program = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
  .appendingPathComponent("run.sh")
guard let path = args.first, URL(fileURLWithPath: path).resolvingSymlinksInPath() == program.resolvingSymlinksInPath() else { exit(1) }

let child = Process()
child.executableURL = program
child.arguments = Array(args.dropFirst())
signal(SIGTERM, SIG_IGN)
let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
term.setEventHandler { child.terminate() }
term.resume()
do { try child.run() } catch {
  FileHandle.standardError.write(Data("cannot start \(program): \(error)\n".utf8))
  exit(1)
}
child.waitUntilExit()
exit(child.terminationStatus)
