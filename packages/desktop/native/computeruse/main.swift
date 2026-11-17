// boathouse-computeruse: Boathouse's own Accessibility / Screen Recording holder. Launched only through LaunchServices
// (`open -g -j -a ... --args --socket PATH`) so TCC attributes the grants to this app, not to Boathouse.app or Electron.
// Wire: one connection = one JSON line in, one JSON line out; closing early cancels the run. Ops: ping, prompt, run, quit.
// `run` takes a closed argv grammar (validated here again, the daemon is not trusted) and executes the bundled agent-desktop.
// No shell, no arbitrary path: the binary is fixed inside this bundle and every argument matches a strict regex.
import Foundation
import AppKit
import ApplicationServices
import CoreGraphics
import Security

let MAX_LINE = 64 * 1024
let MAX_OUT = 64 * 1024 * 1024
let TIMEOUT_S = 30.0
let APP = "^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$"
let SESSION = "^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$"
let REF = "^@[A-Za-z0-9]+:e\\d+$"
let COMBO = "^[A-Za-z0-9][A-Za-z0-9+_-]{0,39}$"
let SOL_LOCAL: Int32 = 0, LOCAL_PEERTOKEN: Int32 = 6

func ok(_ s: String, _ re: String) -> Bool { s.range(of: re, options: .regularExpression) != nil }

// MARK: argv grammar

/// Consumes `--flag VALUE` pairs in the listed order (each at most once). Returns the rest, or nil on any other shape.
func flags(_ a: ArraySlice<String>, _ spec: [(String, String)]) -> ArraySlice<String>? {
  var rest = a
  for (name, re) in spec {
    if rest.first == name {
      guard rest.count >= 2, ok(rest[rest.startIndex + 1], re) else { return nil }
      rest = rest.dropFirst(2)
    }
  }
  return rest
}

/// The validated argv, or nil (bad_argv).
func validArgv(_ v: [String]) -> [String]? {
  guard let op = v.first else { return nil }
  let r = v.dropFirst()
  let app = ("--app", APP), sess = ("--session", SESSION)
  switch op {
  case "status": return r.isEmpty ? v : nil
  case "snapshot":
    guard r.first == "--compact", let x = flags(r.dropFirst(), [app, sess]), x.isEmpty else { return nil }
    return v
  case "screenshot":
    guard r.first == "--app", let x = flags(r, [app, sess]), x.isEmpty else { return nil }
    return v
  case "click":
    guard let ref = r.first, ok(ref, REF), let x = flags(r.dropFirst(), [sess]), x.isEmpty else { return nil }
    return v
  case "type":
    guard let ref = r.first, ok(ref, REF), let x = flags(r.dropFirst(), [sess]), x.count == 2, x.first == "--",
          x[x.startIndex + 1].count <= 10000 else { return nil }
    return v
  case "press":
    guard let c = r.first, ok(c, COMBO), let x = flags(r.dropFirst(), [app, sess]), x.isEmpty else { return nil }
    return v
  case "launch", "close-app":
    guard let a = r.first, ok(a, APP), let x = flags(r.dropFirst(), [sess]), x.isEmpty else { return nil }
    return v
  default: return nil
  }
}

// MARK: socket plumbing

func writeAll(_ fd: Int32, _ s: String) {
  let b = Array((s + "\n").utf8)
  var off = 0
  while off < b.count {
    let n = write(fd, Array(b[off...]), b.count - off)
    if n <= 0 { return }
    off += n
  }
}
func reply(_ fd: Int32, _ o: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) else { return }
  writeAll(fd, s)
}
func fail(_ fd: Int32, _ why: String) { reply(fd, ["ok": false, "why": why]) }

/// One line from the client, nil when it is too long, closed, or silent for 5 s (a stuck client must not hold a thread).
func readLine(_ fd: Int32) -> Data? {
  var buf = Data()
  var tmp = [UInt8](repeating: 0, count: 4096)
  while buf.count <= MAX_LINE {
    var p = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
    if poll(&p, 1, 5000) <= 0 { return nil }
    let n = read(fd, &tmp, tmp.count)
    if n <= 0 { return nil }
    buf.append(contentsOf: tmp[0..<n])
    if let nl = buf.firstIndex(of: 10) { return buf.prefix(upTo: nl) }
  }
  return nil
}

/// DARWIN_USER_TEMP_DIR, the same value `getconf` gives the daemon; $TMPDIR can differ for a process started another way.
func userTemp() -> String {
  var b = [CChar](repeating: 0, count: 1024)
  if confstr(_CS_DARWIN_USER_TEMP_DIR, &b, b.count) > 0 { return String(cString: b) }
  return NSTemporaryDirectory()
}

/// Creates the directory 0700 if missing; refuses one that is not ours.
func privateDir(_ path: String) -> Bool {
  mkdir(path, 0o700)
  var st = stat()
  guard lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFDIR, st.st_uid == getuid() else { return false }
  return chmod(path, 0o700) == 0
}

func sockaddr(_ path: String) -> (sockaddr_un, socklen_t)? {
  var a = sockaddr_un()
  a.sun_family = sa_family_t(AF_UNIX)
  let bytes = Array(path.utf8CString)
  guard bytes.count <= MemoryLayout.size(ofValue: a.sun_path) else { return nil }
  withUnsafeMutableBytes(of: &a.sun_path) { $0.copyBytes(from: bytes.map { UInt8(bitPattern: $0) }) }
  return (a, socklen_t(MemoryLayout<sockaddr_un>.size))
}

// MARK: peer checks

func teamId(_ code: SecStaticCode) -> (team: String?, id: String?) {
  var info: CFDictionary?
  guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
        let d = info as? [String: Any] else { return (nil, nil) }
  return (d[kSecCodeInfoTeamIdentifier as String] as? String, d[kSecCodeInfoIdentifier as String] as? String)
}
let myTeam: String? = {
  var me: SecCode?
  var st: SecStaticCode?
  guard SecCodeCopySelf([], &me) == errSecSuccess, let me, SecCodeCopyStaticCode(me, [], &st) == errSecSuccess, let st else { return nil }
  return teamId(st).team
}()

/// Same user always; when this helper is Team-ID signed, the peer must be a validly signed Boathouse binary of the same team.
/// ponytail: the Team-ID branch only runs for a Developer-ID helper; it is not exercised by the ad-hoc dev build.
func peerOK(_ fd: Int32) -> Bool {
  var uid: uid_t = 0, gid: gid_t = 0
  guard getpeereid(fd, &uid, &gid) == 0, uid == getuid() else { return false }
  guard let team = myTeam else { return true }
  var tok = [UInt32](repeating: 0, count: 8)
  var len = socklen_t(32)
  guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &tok, &len) == 0 else { return false }
  var guest: SecCode?
  let attrs = [kSecGuestAttributeAudit: Data(bytes: tok, count: 32)] as CFDictionary
  guard SecCodeCopyGuestWithAttributes(nil, attrs, [], &guest) == errSecSuccess, let guest,
        SecCodeCheckValidity(guest, [], nil) == errSecSuccess else { return false }
  var st: SecStaticCode?
  guard SecCodeCopyStaticCode(guest, [], &st) == errSecSuccess, let st else { return false }
  let t = teamId(st)
  return t.team == team && (t.id ?? "").hasPrefix("com.natejly.boathouse")
}

// MARK: running agent-desktop

final class Run {
  let proc = Process()
  var why: String? // set by whoever kills it: locked | timeout | cancel
  var out = Data()
  let lock = NSLock()
}
var runs: [Run] = []
let runsLock = NSLock()

func kill(_ r: Run, _ why: String) {
  r.lock.lock(); if r.why == nil { r.why = why }; r.lock.unlock()
  if r.proc.isRunning { kill(r.proc.processIdentifier, SIGKILL) }
}

let stateDir: String? = { let d = userTemp() + "boathouse-agent-desktop"; return privateDir(d) ? d : nil }()
let resDir: String = { URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0]).resolvingSymlinksInPath().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Resources/agent-desktop").path }()

func doRun(_ fd: Int32, _ argv: [String]) {
  guard let argv = validArgv(argv) else { return fail(fd, "bad_argv") }
  let op = argv[0]
  if op != "status" && screenLocked() { return fail(fd, "locked") }
  if op != "status" && op != "screenshot" && !AXIsProcessTrusted() { return fail(fd, "accessibility") }
  guard let home = stateDir else { return fail(fd, "spawn") }
  let r = Run()
  r.proc.executableURL = URL(fileURLWithPath: resDir + "/agent-desktop-darwin-arm64")
  r.proc.arguments = argv
  r.proc.environment = ["PATH": "/usr/bin:/bin", "HOME": NSHomeDirectory(), "TMPDIR": userTemp(),
                        "AGENT_DESKTOP_MACOS_HELPER_PATH": resDir + "/agent-desktop-macos-helper-darwin-arm64", "AGENT_DESKTOP_HOME": home]
  let pipe = Pipe()
  r.proc.standardOutput = pipe
  r.proc.standardError = FileHandle.nullDevice
  r.proc.standardInput = FileHandle.nullDevice
  // Registered before launch, then the lock is read again: a lock that lands in between still kills this run.
  runsLock.lock(); runs.append(r); runsLock.unlock()
  defer { runsLock.lock(); runs.removeAll { $0 === r }; runsLock.unlock() }
  do { try r.proc.run() } catch { return fail(fd, "spawn") }
  if op != "status" && screenLocked() { kill(r, "locked") }
  let done = DispatchSemaphore(value: 0)
  let h = pipe.fileHandleForReading
  DispatchQueue.global().async {
    while true {
      let c = h.availableData
      if c.isEmpty { break }
      r.lock.lock(); if r.out.count < MAX_OUT { r.out.append(c.prefix(MAX_OUT - r.out.count)) }; r.lock.unlock()
    }
    done.signal()
  }
  let deadline = Date().addingTimeInterval(TIMEOUT_S)
  while r.proc.isRunning {
    if Date() > deadline { kill(r, "timeout") }
    // The client sends nothing after its request: any readable event is a hangup (or junk), both cancel.
    var p = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
    if poll(&p, 1, 50) > 0 { kill(r, "cancel") }
  }
  // A grandchild can keep the pipe open past the CLI's exit: take what arrived after a short grace.
  _ = done.wait(timeout: .now() + 1)
  r.lock.lock(); let why = r.why; let out = String(decoding: r.out, as: UTF8.self); r.lock.unlock()
  if let why { if why != "cancel" { fail(fd, why) }; return }
  reply(fd, ["ok": true, "exitCode": Int(r.proc.terminationStatus), "stdout": out])
}

// MARK: ops

func handle(_ fd: Int32) {
  defer { close(fd) }
  guard peerOK(fd), let line = readLine(fd) else { return }
  guard let m = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else { return fail(fd, "unknown") }
  switch m["op"] as? String {
  case "ping":
    reply(fd, ["ok": true, "pid": Int(getpid()), "version": (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "0",
               "accessibility": AXIsProcessTrusted(), "screen": CGPreflightScreenCaptureAccess(), "locked": screenLocked()])
  case "prompt":
    // Only when not already granted, so a granted user never sees a dialog.
    switch m["perm"] as? String {
    case "accessibility":
      let g = AXIsProcessTrusted() || AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
      reply(fd, ["ok": true, "granted": g])
    case "screen":
      reply(fd, ["ok": true, "granted": CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()])
    default: fail(fd, "unknown")
    }
  case "run":
    guard let argv = m["argv"] as? [String] else { return fail(fd, "bad_argv") }
    doRun(fd, argv)
  case "quit":
    reply(fd, ["ok": true])
    exit(0)
  default: fail(fd, "unknown")
  }
}

// MARK: start

signal(SIGPIPE, SIG_IGN)
var sockPath = userTemp() + "boathouse-cua/cua.sock"
if let i = CommandLine.arguments.firstIndex(of: "--socket"), i + 1 < CommandLine.arguments.count { sockPath = CommandLine.arguments[i + 1] }
guard privateDir((sockPath as NSString).deletingLastPathComponent), let (addr, alen) = sockaddr(sockPath) else { exit(2) }

// A live helper already on the socket wins; anything else there is a stale file from a crash.
let probe = socket(AF_UNIX, SOCK_STREAM, 0)
var pa = addr
if withUnsafePointer(to: &pa, { $0.withMemoryRebound(to: Foundation.sockaddr.self, capacity: 1) { connect(probe, $0, alen) } }) == 0 { exit(3) }
close(probe)
unlink(sockPath)

let srv = socket(AF_UNIX, SOCK_STREAM, 0)
var ba = addr
guard withUnsafePointer(to: &ba, { $0.withMemoryRebound(to: Foundation.sockaddr.self, capacity: 1) { bind(srv, $0, alen) } }) == 0,
      chmod(sockPath, 0o600) == 0, listen(srv, 8) == 0 else { exit(4) }

DispatchQueue.global().async {
  while true {
    let c = accept(srv, nil, nil)
    if c < 0 { continue }
    DispatchQueue.global().async { handle(c) }
  }
}

// Locking the screen kills whatever is running at once, not just the next request.
DistributedNotificationCenter.default().addObserver(forName: NSNotification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { _ in
  runsLock.lock(); let all = runs; runsLock.unlock()
  for r in all { kill(r, "locked") }
}
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
