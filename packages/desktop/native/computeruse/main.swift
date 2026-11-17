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
import CommonCrypto

let MAX_LINE = 64 * 1024
let MAX_OUT = 64 * 1024 * 1024
let TIMEOUT_S = 30.0
let MAX_CONNS = 8
// \z, not $: $ also matches before a trailing newline. [0-9], not \d: \d matches other scripts' digits.
let APP = "^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}\\z"
let SESSION = "^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}\\z"
let REF = "^@[A-Za-z0-9]+:e[0-9]+\\z"
let COMBO = "^[A-Za-z0-9][A-Za-z0-9+_-]{0,39}\\z"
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
func hungUp(_ fd: Int32) -> Bool { var p = pollfd(fd: fd, events: Int16(POLLIN), revents: 0); return poll(&p, 1, 0) > 0 }

/// One line from the client, nil when it is too long, closed, or not complete within 5 s overall (a trickling client must not hold a thread).
func readLine(_ fd: Int32) -> Data? {
  var buf = Data()
  var tmp = [UInt8](repeating: 0, count: 4096)
  let end = Date().addingTimeInterval(5)
  while buf.count <= MAX_LINE {
    let ms = Int32(max(0, end.timeIntervalSinceNow * 1000))
    var p = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
    if ms == 0 || poll(&p, 1, ms) <= 0 { return nil }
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

// MARK: identity and peer checks
// Identity is this helper's own leaf certificate (not a Team ID), so a stable self-signed local identity works as well as Developer ID.
// An ad-hoc helper has no certificate: it serves ping only, unless Info.plist has BHDevAllowSameUser (dev builds), which keeps a uid-only check.

func leafCert(_ code: SecStaticCode) -> Data? {
  var info: CFDictionary?
  guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
        let d = info as? [String: Any], let certs = d[kSecCodeInfoCertificates as String] as? [SecCertificate], let c = certs.first else { return nil }
  return SecCertificateCopyData(c) as Data
}
func identifier(_ code: SecStaticCode) -> String? {
  var info: CFDictionary?
  guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
        let d = info as? [String: Any] else { return nil }
  return d[kSecCodeInfoIdentifier as String] as? String
}
let myLeaf: Data? = {
  var me: SecCode?
  var st: SecStaticCode?
  guard SecCodeCopySelf([], &me) == errSecSuccess, let me, SecCodeCopyStaticCode(me, [], &st) == errSecSuccess, let st else { return nil }
  return leafCert(st)
}()
let devAllow = (Bundle.main.infoDictionary?["BHDevAllowSameUser"] as? Bool) == true
/// Requirement every executable we spawn must satisfy: signed by the same certificate as this helper.
let leafReq: SecRequirement? = {
  guard let leaf = myLeaf else { return nil }
  var sha = [UInt8](repeating: 0, count: Int(CC_SHA1_DIGEST_LENGTH))
  leaf.withUnsafeBytes { _ = CC_SHA1($0.baseAddress, CC_LONG(leaf.count), &sha) }
  var req: SecRequirement?
  SecRequirementCreateWithString("certificate leaf = H\"\(sha.map { String(format: "%02x", $0) }.joined())\"" as CFString, [], &req)
  return req
}()
let PEERS: Set<String> = ["com.natejly.boathouse", "com.natejly.boathouse.helper"] // main app and utilityProcess host; exact, no prefix

func peerToken(_ fd: Int32) -> [UInt32]? {
  var tok = [UInt32](repeating: 0, count: 8)
  var len = socklen_t(32)
  return getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &tok, &len) == 0 ? tok : nil
}
func sameUser(_ fd: Int32) -> Bool { var u: uid_t = 0, g: gid_t = 0; return getpeereid(fd, &u, &g) == 0 && u == getuid() }

/// Signed helper: the peer must be validly signed by our certificate and be one of the Boathouse identifiers.
func peerOK(_ tok: [UInt32]) -> Bool {
  guard let mine = myLeaf else { return false }
  var guest: SecCode?
  let attrs = [kSecGuestAttributeAudit: Data(bytes: tok, count: 32)] as CFDictionary
  guard SecCodeCopyGuestWithAttributes(nil, attrs, [], &guest) == errSecSuccess, let guest,
        SecCodeCheckValidity(guest, [], nil) == errSecSuccess else { return false }
  var st: SecStaticCode?
  guard SecCodeCopyStaticCode(guest, [], &st) == errSecSuccess, let st, leafCert(st) == mine else { return false }
  return PEERS.contains(identifier(st) ?? "")
}

/// A child still suspended after exec: its image must be signed by our certificate, so a swapped binary in a user-writable install dir never runs.
/// ponytail: dev mode without a certificate skips this (documented dev risk: anyone who can write the bundle can run code with our TCC grants).
func childOK(_ pid: pid_t) -> Bool {
  guard let req = leafReq else { return devAllow }
  var guest: SecCode?
  guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: Int(pid)] as CFDictionary, [], &guest) == errSecSuccess, let guest else { return false }
  return SecCodeCheckValidity(guest, [], req) == errSecSuccess
}
/// agent-desktop starts its macOS helper itself, after we stop watching: check that file on disk before spawning (small TOCTOU window).
func fileOK(_ path: String) -> Bool {
  guard let req = leafReq else { return devAllow }
  var sc: SecStaticCode?
  guard SecStaticCodeCreateWithPath(URL(fileURLWithPath: path) as CFURL, [], &sc) == errSecSuccess, let sc else { return false }
  return SecStaticCodeCheckValidity(sc, [], req) == errSecSuccess
}

// MARK: running agent-desktop

final class Run {
  var pid: pid_t = 0
  var why: String? // set by whoever kills it: locked | timeout | cancel | tampered
  var reaped = false
  var status: Int32 = 0
  var out = Data()
  let lock = NSLock()
}
var runs: [Run] = []
let runsLock = NSLock()
let runSlot = DispatchSemaphore(value: 1) // agent-desktop session state is not safe to share: one run at a time

/// Kills the whole process group (agent-desktop's grandchildren too). Never after reaping: the pid could be reused.
func stop(_ r: Run, _ why: String) {
  r.lock.lock(); defer { r.lock.unlock() }
  if r.why == nil { r.why = why }
  if !r.reaped && r.pid > 0 { killpg(r.pid, SIGKILL) }
}
func reap(_ r: Run) -> Bool {
  r.lock.lock(); defer { r.lock.unlock() }
  if r.reaped { return true }
  var st: Int32 = 0
  let w = waitpid(r.pid, &st, WNOHANG)
  if w == 0 { return false }
  r.reaped = true
  r.status = w == r.pid ? st : 0
  return true
}

let stateDir: String? = { let d = userTemp() + "boathouse-agent-desktop"; return privateDir(d) ? d : nil }()
let resDir: String = { URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0]).resolvingSymlinksInPath().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Resources/agent-desktop").path }()

/// Starts the CLI suspended, in its own process group, stdout to `outFd`, no other fd inherited (the client socket included).
func spawnSuspended(_ path: String, _ argv: [String], _ env: [String], _ outFd: Int32) -> pid_t? {
  var attr: posix_spawnattr_t?
  var fa: posix_spawn_file_actions_t?
  posix_spawnattr_init(&attr); posix_spawn_file_actions_init(&fa)
  defer { posix_spawnattr_destroy(&attr); posix_spawn_file_actions_destroy(&fa) }
  posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_START_SUSPENDED | POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT))
  posix_spawnattr_setpgroup(&attr, 0)
  posix_spawn_file_actions_addopen(&fa, 0, "/dev/null", O_RDONLY, 0)
  posix_spawn_file_actions_adddup2(&fa, outFd, 1)
  posix_spawn_file_actions_addopen(&fa, 2, "/dev/null", O_WRONLY, 0)
  let a = ([path] + argv).map { strdup($0) } + [nil]
  let e = env.map { strdup($0) } + [nil]
  defer { a.forEach { free($0) }; e.forEach { free($0) } }
  var pid: pid_t = 0
  return posix_spawn(&pid, path, &fa, &attr, a, e) == 0 ? pid : nil
}

func doRun(_ fd: Int32, _ argv: [String]) {
  guard let argv = validArgv(argv) else { return fail(fd, "bad_argv") }
  let op = argv[0]
  // Wait for the slot, but notice a client that gave up meanwhile: its command must not run afterwards.
  let waitEnd = Date().addingTimeInterval(TIMEOUT_S)
  var got = false
  while Date() < waitEnd {
    if runSlot.wait(timeout: .now() + 0.05) == .success { got = true; break }
    if hungUp(fd) { return }
  }
  guard got else { return fail(fd, "timeout") }
  defer { runSlot.signal() }
  if op != "status" && screenUnavailable() { return fail(fd, "locked") }
  if op != "status" && op != "screenshot" && !AXIsProcessTrusted() { return fail(fd, "accessibility") }
  guard let home = stateDir else { return fail(fd, "spawn") }
  let bin = resDir + "/agent-desktop-darwin-arm64", macHelper = resDir + "/agent-desktop-macos-helper-darwin-arm64"
  guard fileOK(macHelper) else { return fail(fd, "tampered") }
  var p = [Int32](repeating: 0, count: 2)
  guard pipe(&p) == 0 else { return fail(fd, "spawn") }
  fcntl(p[0], F_SETFD, FD_CLOEXEC); fcntl(p[1], F_SETFD, FD_CLOEXEC)
  let env = ["PATH=/usr/bin:/bin", "HOME=" + NSHomeDirectory(), "TMPDIR=" + userTemp(),
             "AGENT_DESKTOP_MACOS_HELPER_PATH=" + macHelper, "AGENT_DESKTOP_HOME=" + home]
  let r = Run()
  // Registered before the child can run, then the lock is read again: a lock that lands in between still kills this run.
  runsLock.lock(); runs.append(r); runsLock.unlock()
  defer { runsLock.lock(); runs.removeAll { $0 === r }; runsLock.unlock() }
  guard let pid = spawnSuspended(bin, argv, env, p[1]) else { close(p[0]); close(p[1]); return fail(fd, "spawn") }
  close(p[1])
  r.lock.lock(); r.pid = pid; r.lock.unlock()
  if !childOK(pid) { stop(r, "tampered") }
  else if op != "status" && screenUnavailable() { stop(r, "locked") }
  r.lock.lock(); let killed = r.why != nil; r.lock.unlock()
  if !killed { kill(pid, SIGCONT) }
  let done = DispatchSemaphore(value: 0)
  let rfd = p[0] // the reader owns and closes it
  DispatchQueue.global().async {
    var tmp = [UInt8](repeating: 0, count: 65536)
    while true {
      let n = read(rfd, &tmp, tmp.count)
      if n <= 0 { break }
      r.lock.lock(); if r.out.count < MAX_OUT { r.out.append(contentsOf: tmp[0..<min(n, MAX_OUT - r.out.count)]) }; r.lock.unlock()
    }
    close(rfd)
    done.signal()
  }
  let deadline = Date().addingTimeInterval(TIMEOUT_S)
  while !reap(r) {
    if Date() > deadline { stop(r, "timeout") }
    // The client sends nothing after its request: any readable event is a hangup (or junk), both cancel.
    var pf = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
    if poll(&pf, 1, 50) > 0 { stop(r, "cancel") }
  }
  // A grandchild can keep the pipe open past the CLI's exit: take what arrived after a short grace.
  _ = done.wait(timeout: .now() + 1)
  r.lock.lock(); let why = r.why; let out = String(decoding: r.out, as: UTF8.self); let st = r.status; r.lock.unlock()
  if let why { if why != "cancel" { fail(fd, why) }; return }
  let code = (st & 0x7f) == 0 ? Int((st >> 8) & 0xff) : 128 + Int(st & 0x7f)
  reply(fd, ["ok": true, "exitCode": code, "stdout": out])
}

// MARK: ops

func handle(_ fd: Int32) {
  defer { close(fd) }
  guard sameUser(fd), let t1 = peerToken(fd) else { return }
  let trusted: Bool
  if myLeaf != nil { guard peerOK(t1) else { return }; trusted = true } else { trusted = devAllow }
  guard let line = readLine(fd) else { return }
  // The fd may have been handed to a forked child that then exec'd a signed binary: the peer must be the same process image as at accept.
  guard peerToken(fd) == t1 else { return }
  guard let m = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else { return fail(fd, "unknown") }
  switch m["op"] as? String {
  case "ping":
    reply(fd, ["ok": true, "pid": Int(getpid()), "version": (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "0",
               "accessibility": AXIsProcessTrusted(), "screen": CGPreflightScreenCaptureAccess(), "locked": screenUnavailable(), "signed": myLeaf != nil])
  case "prompt":
    guard trusted else { return fail(fd, "unsigned") }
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
    guard trusted else { return fail(fd, "unsigned") }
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
let sockDir = (sockPath as NSString).deletingLastPathComponent
guard privateDir(sockDir), let (addr, alen) = sockaddr(sockPath) else { exit(2) }

// Held for the life of the process: two helpers starting together cannot both unlink and bind.
let lockFd = open(sockDir + "/cua.lock", O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
guard lockFd >= 0, flock(lockFd, LOCK_EX | LOCK_NB) == 0 else { exit(3) }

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

var conns = 0
let connsLock = NSLock()
DispatchQueue.global().async {
  while true {
    let c = accept(srv, nil, nil)
    if c < 0 { continue }
    connsLock.lock(); let full = conns >= MAX_CONNS; if !full { conns += 1 }; connsLock.unlock()
    if full { close(c); continue }
    DispatchQueue.global().async { handle(c); connsLock.lock(); conns -= 1; connsLock.unlock() }
  }
}

// Locking the screen kills whatever is running at once, not just the next request.
DistributedNotificationCenter.default().addObserver(forName: NSNotification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { _ in
  runsLock.lock(); let all = runs; runsLock.unlock()
  for r in all { stop(r, "locked") }
}
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
