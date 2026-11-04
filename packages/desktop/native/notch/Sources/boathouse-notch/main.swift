// boathouse-notch: menu-bar pill. Protocol v1, one JSON object per line on stdin/stdout.
// Exits on {"v":1,"op":"quit"} or when stdin closes, so the process is never left behind.
import AppKit
import DynamicNotchKit
import SwiftUI

@main
enum Boot {
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let model = NotchModel()
    model.start()
    app.run()
  }
}

struct Run { var agentName: String?; var tool: String?; var step: Int; var startedAt: Double?; var pending: Int; var approvalId: String? }

@MainActor
final class NotchModel: ObservableObject {
  @Published var voiceActive = false
  @Published var muted = false
  @Published var levels: [Double] = [0, 0, 0, 0, 0]
  @Published var recording = false
  @Published var transcribing = false
  @Published var startedAt: Double?
  @Published var run: Run?
  @Published var hover = false
  @Published var chat = false
  @Published var thread = false
  @Published var draft = ""
  @Published var reply = ""
  /// A transient line (instant command result). Shows the pill for its duration even when idle.
  @Published var flash = ""
  private var flashTimer: Timer?
  @Published var status = ""
  @Published var lines: [String] = []
  var hideFullscreen = true
  var fallback = false
  var display = ""

  private var buf = Data()
  private var notch: DynamicNotch<Expanded, Pill, EmptyView>?
  private var gen = 0
  private var reported: [Int] = []
  private var signals: [DispatchSourceSignal] = []
  private var timer: Timer?
  private var keys: Any?
  private var runChat = false

  var visible: Bool { voiceActive || recording || transcribing || !flash.isEmpty || !status.isEmpty || run != nil || (chat && runChat) }

  func start() {
    let n = DynamicNotch(hoverBehavior: DynamicNotchHoverBehavior(rawValue: 0), style: .notch) {
      Expanded(model: self)
    } compactLeading: {
      Pill(model: self)
    }
    notch = n
    motion(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in self?.motion(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion); self?.apply() }
    }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in self?.apply() }
    }
    keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
      if e.keyCode == 53, self?.chat == true { Task { @MainActor in self?.closeChat() }; return nil }
      return e
    }
    timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in Task { @MainActor in self?.seal() } }
    listen()
    apply()
  }

  func setHover(_ on: Bool) {
    hover = on
    if !on && !chat { apply() }
    else if on { apply() }
  }

  func openChat() {
    runChat = !(voiceActive || recording || transcribing)
    chat = true
    send(["v": 1, "op": "openQuickChat"])
    apply()
    NSApp.windows.first?.makeKey()
  }

  func closeChat() {
    chat = false
    apply()
  }

  func submit() {
    let t = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    draft = ""
    guard !t.isEmpty, t.count <= 400, t.unicodeScalars.allSatisfy({ $0.value >= 32 }) else { return }
    lines.append(t)
    send(["v": 1, "op": "submit", "text": t])
  }

  func emit(_ op: String) { send(["v": 1, "op": op]) }

  func openCard() {
    guard let id = run?.approvalId else { emit("open"); return }
    send(["v": 1, "op": "open", "id": id])
  }

  private func listen() {
    signal(SIGPIPE, SIG_IGN)
    FileHandle.standardInput.readabilityHandler = { h in
      let data = h.availableData
      if data.isEmpty { exit(0) } // parent closed stdin: do not stay running
      Task { @MainActor in self.ingest(data) }
    }
    for sig in [SIGTERM, SIGINT] {
      signal(sig, SIG_IGN)
      let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
      src.setEventHandler { exit(0) }
      src.resume()
      signals.append(src)
    }
  }

  private func ingest(_ data: Data) {
    buf.append(data)
    if buf.count > 65_536 { buf.removeAll() }
    while let i = buf.firstIndex(of: 10) {
      let line = buf.prefix(upTo: i)
      buf.removeSubrange(..<(i + 1))
      if line.count <= 16_384, let s = String(data: line, encoding: .utf8) { handle(s) }
    }
  }

  private func handle(_ line: String) {
    guard let data = line.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          obj["v"] as? Int == 1, let op = obj["op"] as? String else { return }
    switch op {
    case "quit": exit(0)
    case "reply":
      guard let t = plain(obj["text"]) else { return }
      reply = t
      lines.append(t)
    case "flash":
      guard let ms = (obj["ms"] as? NSNumber).map({ Double(truncating: $0) }), ms.isFinite, ms >= 0 else { return }
      let raw = obj["text"] as? String ?? ""
      flashTimer?.invalidate()
      flashTimer = nil
      if raw.isEmpty { flash = "" } else {
        guard let t = plain(raw) else { return }
        flash = t
        flashTimer = Timer.scheduledTimer(withTimeInterval: min(ms, 120_000) / 1000, repeats: false) { [weak self] _ in
          Task { @MainActor in self?.flash = ""; self?.apply() }
        }
      }
      apply()
    case "status":
      // Empty clears. Same plain-text rules as reply, but 80 chars.
      guard let t = obj["text"] as? String, t.count <= 80, t.unicodeScalars.allSatisfy({ $0.value >= 32 }) else { return }
      status = t.trimmingCharacters(in: .whitespaces)
      if !visible { chat = false; hover = false }
      apply()
    case "settings":
      guard let hide = obj["hideFullscreen"] as? Bool, let fall = obj["fallback"] as? Bool, let id = obj["display"] as? String, id.count <= 16, id.allSatisfy(\.isNumber) else { return }
      hideFullscreen = hide
      fallback = fall
      display = id
      apply()
    case "state":
      guard let voice = obj["voice"] as? [String: Any], let meeting = obj["meeting"] as? [String: Any],
            let active = voice["active"] as? Bool, let mute = voice["muted"] as? Bool,
            let raw = voice["level"] as? [Any], raw.count <= 8,
            let rec = meeting["recording"] as? Bool, let tr = meeting["transcribing"] as? Bool else { return }
      var lv: [Double] = []
      for item in raw {
        guard let n = (item as? NSNumber).map({ Double(truncating: $0) }), n.isFinite, n >= 0, n <= 1 else { return }
        lv.append(n)
      }
      let at: Double? = {
        if meeting["startedAt"] is NSNull || meeting["startedAt"] == nil { return nil }
        guard let n = (meeting["startedAt"] as? NSNumber).map({ Double(truncating: $0) }), n.isFinite, n >= 0 else { return -1 }
        return n
      }()
      if at == -1 { return }
      var next: Run?
      if let r = obj["run"], !(r is NSNull) {
        guard let o = r as? [String: Any], let parsed = parseRun(o) else { return }
        next = parsed
      }
      run = next
      voiceActive = active
      muted = mute
      levels = (0..<5).map { $0 < lv.count ? lv[$0] : 0 }
      recording = rec
      transcribing = tr
      startedAt = at
      if !visible { chat = false; hover = false }
      apply()
    default: break
    }
  }

  private func parseRun(_ o: [String: Any]) -> Run? {
    func name(_ v: Any?, _ ok: (String) -> Bool) -> String?? {
      if v is NSNull { return .some(nil) }
      guard let s = plain(v), ok(s) else { return nil }
      return .some(s)
    }
    func count(_ v: Any?) -> Int? {
      guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue == n.doubleValue.rounded(), n.doubleValue >= 0, n.doubleValue <= 1_000_000 else { return nil }
      return n.intValue
    }
    func word(_ s: String, _ max: Int, dot: Bool) -> Bool {
      s.count <= max && s.unicodeScalars.allSatisfy { $0.isASCII && (CharacterSet.alphanumerics.contains($0) || "_-:".unicodeScalars.contains($0) || (dot && $0 == ".")) }
    }
    guard let agent = name(o["agentName"], { _ in true }),
          let tool = name(o["tool"], { word($0, 64, dot: true) }),
          let card = name(o["approvalId"], { word($0, 128, dot: false) }),
          let step = count(o["step"]), let pending = count(o["pendingApprovals"]) else { return nil }
    if card != nil && pending == 0 { return nil }
    var at: Double?
    if !(o["startedAt"] is NSNull) && o["startedAt"] != nil {
      guard let n = (o["startedAt"] as? NSNumber).map({ Double(truncating: $0) }), n.isFinite, n >= 0 else { return nil }
      at = n
    }
    return Run(agentName: agent, tool: tool, step: step, startedAt: at, pending: pending, approvalId: card)
  }

  private func plain(_ v: Any?) -> String? {
    guard let s = v as? String else { return nil }
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, t.count <= 400, t.unicodeScalars.allSatisfy({ $0.value >= 32 }) else { return nil }
    return t
  }

  private func motion(_ reduce: Bool) {
    guard let notch else { return }
    if reduce {
      let none = Animation.linear(duration: 0)
      notch.transitionConfiguration = .init(openingAnimation: none, closingAnimation: none, conversionAnimation: none, skipIntermediateHides: true)
    } else {
      notch.transitionConfiguration = .init(skipIntermediateHides: true)
    }
  }

  private func apply() {
    gen += 1
    let g = gen
    let show = visible
    let open = chat || hover
    Task { @MainActor in
      guard g == gen, let notch else { return }
      guard show, let screen = pick(), allowed(screen) else { await notch.hide(); seal(); return }
      guard g == gen else { return }
      if open { await notch.expand(on: screen) } else { await notch.compact(on: screen) }
      seal()
    }
  }

  private func pick() -> NSScreen? {
    let all = NSScreen.screens
    if !display.isEmpty, let s = all.first(where: { screenId($0) == display }) { return s }
    return all.first(where: hasNotch) ?? all.first
  }

  private func allowed(_ s: NSScreen) -> Bool {
    // ponytail: menu-bar height stands in for full-screen. A Mac that always hides the menu bar hides the pill too.
    // The owner's own dictation: an open mic must be visible, so a status ignores both the full-screen and the no-notch settings.
    if !status.isEmpty { return true }
    if hideFullscreen && s.frame.maxY - s.visibleFrame.maxY < 1 { return false }
    if !hasNotch(s) && !fallback { return false }
    return true
  }

  /// sharingType .none on every panel so ScreenCaptureKit and window lists skip them. Clicks outside the pill pass through.
  private func seal() {
    for w in NSApp.windows {
      w.sharingType = .none
      w.hasShadow = false
      w.hidesOnDeactivate = false
      w.collectionBehavior.formUnion([.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle])
      let hot = hotRect(w)
      let inside = hot.contains(NSEvent.mouseLocation)
      if w.ignoresMouseEvents == inside { w.ignoresMouseEvents = !inside }
    }
    let ids = NSApp.windows.map(\.windowNumber).filter { $0 > 0 }
    guard NSApp.windows.allSatisfy({ $0.sharingType == .none }), ids != reported, !ids.isEmpty else { return }
    reported = ids
    send(["v": 1, "op": "ready", "sharing": "none", "windows": ids])
  }

  private func hotRect(_ w: NSWindow) -> NSRect {
    guard let s = w.screen ?? pick() else { return .zero }
    let bar = max(s.frame.maxY - s.visibleFrame.maxY, s.safeAreaInsets.top, 24)
    let expanded = chat || hover
    let h = expanded ? bar + 220 : bar
    let width: CGFloat = expanded ? 360 : min(220, s.frame.width * 0.2)
    return NSRect(x: s.frame.midX - width / 2, y: s.frame.maxY - h, width: width, height: h)
  }

  private func send(_ obj: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(obj), let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    var line = data
    line.append(0x0A)
    FileHandle.standardOutput.write(line)
  }
}

private func hasNotch(_ s: NSScreen) -> Bool {
  s.auxiliaryTopLeftArea?.width != nil && s.auxiliaryTopRightArea?.width != nil
}
private func screenId(_ s: NSScreen) -> String {
  (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.stringValue ?? ""
}
private func clock(_ at: Double?) -> String {
  guard let at, at > 0 else { return "0:00" }
  let s = max(0, Int(Date().timeIntervalSince1970 - at / 1000))
  return String(format: "%d:%02d", s / 60, s % 60)
}

private struct Pill: View {
  @ObservedObject var model: NotchModel
  private var label: String {
    if !model.flash.isEmpty { return model.flash }
    if !model.status.isEmpty { return model.status }
    if let r = model.run, r.pending > 0 { return r.pending == 1 ? "1 approval waiting" : "\(r.pending) approvals waiting" }
    if model.voiceActive { return "Voice call" }
    if model.recording || model.transcribing { return "Meeting" }
    return "\(model.run?.agentName ?? "Bot") working"
  }
  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { ctx in
      HStack(spacing: 4) {
        if let run = model.run {
          if run.pending > 0 {
            Circle().fill(.orange).frame(width: 6, height: 6)
              .opacity(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || Int(ctx.date.timeIntervalSince1970) % 2 == 0 ? 1 : 0.35)
            Text(run.pending > 99 ? "99+" : "\(run.pending)").font(.system(size: 11, design: .monospaced)).foregroundStyle(.white)
          } else {
            Circle().fill(.white).frame(width: 6, height: 6)
            if run.step > 0 { Text("\(run.step)").font(.system(size: 11, design: .monospaced)).foregroundStyle(.white) }
          }
        }
        if model.voiceActive {
          HStack(spacing: 2) {
            ForEach(0..<5, id: \.self) { i in
              Capsule().fill(.white).frame(width: 2, height: 3 + CGFloat(model.levels[i]) * 9)
            }
          }
          Circle().fill(.red).frame(width: 6, height: 6)
        }
        if model.recording || model.transcribing {
          Circle().fill(.red).frame(width: 6, height: 6)
          Text(clock(model.startedAt)).font(.system(size: 11, design: .monospaced)).foregroundStyle(.white)
        }
        if !model.flash.isEmpty {
          Text(model.flash).font(.system(size: 11)).lineLimit(1).foregroundStyle(.white)
        } else if !model.status.isEmpty {
          Circle().fill(.red).frame(width: 6, height: 6)
          Text(model.status).font(.system(size: 11)).lineLimit(1).foregroundStyle(.white)
        }
      }
      .padding(.horizontal, 6)
      .onHover { model.setHover($0) }
      .onTapGesture { if let r = model.run, r.pending > 0 { model.openCard() } else { model.openChat() } }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
    }
  }
}

private struct Expanded: View {
  @ObservedObject var model: NotchModel
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if model.chat {
        TextField("Message", text: $model.draft)
          .textFieldStyle(.plain)
          .foregroundStyle(.white)
          .onSubmit { model.submit() }
        if !model.reply.isEmpty {
          Text(model.reply).lineLimit(1).foregroundStyle(.white)
          Button("Open in Boathouse") { model.emit("open") }.buttonStyle(.plain).foregroundStyle(.white)
        }
        // The thread stays closed until this is pressed. Only the field and one reply show before that.
        if model.lines.count > 1 {
          Button(model.thread ? "Hide" : "Thread") { model.thread.toggle() }.buttonStyle(.plain).foregroundStyle(.white)
        }
        if model.thread {
          ForEach(Array(model.lines.enumerated()), id: \.offset) { _, line in
            Text(line).lineLimit(1).foregroundStyle(.white)
          }
        }
      } else {
        if !model.status.isEmpty { Text(model.status).foregroundStyle(.white) }
        if let run = model.run {
          if let name = run.agentName {
            TimelineView(.periodic(from: .now, by: 1)) { _ in
              Text([name, run.tool ?? "Thinking", run.step > 0 ? "step \(run.step)" : nil, clock(run.startedAt)].compactMap { $0 }.joined(separator: " · "))
                .lineLimit(1).foregroundStyle(.white)
            }
          }
          if run.pending > 0 {
            HStack(spacing: 12) {
              Text(run.pending == 1 ? "1 approval waiting" : "\(run.pending) approvals waiting").foregroundStyle(.white)
              Button("Open") { model.openCard() }.buttonStyle(.plain).foregroundStyle(.white)
            }
          }
        }
        if model.voiceActive {
          HStack(spacing: 12) {
            Button(model.muted ? "Unmute" : "Mute") { model.emit("mute") }.buttonStyle(.plain).foregroundStyle(.white)
            Button("End") { model.emit("end") }.buttonStyle(.plain).foregroundStyle(.white)
          }
        }
        if model.recording || model.transcribing {
          TimelineView(.periodic(from: .now, by: 1)) { _ in
            HStack(spacing: 12) {
              Text(model.transcribing && !model.recording ? "Transcribing" : "Recording").foregroundStyle(.white)
              Text(clock(model.startedAt)).font(.system(size: 12, design: .monospaced)).foregroundStyle(.white)
              Button("Stop") { model.emit("stop") }.buttonStyle(.plain).foregroundStyle(.white)
            }
          }
        }
      }
    }
    .padding(12)
    .frame(maxWidth: 320, alignment: .leading)
    .onHover { model.setHover($0) }
    .onTapGesture { if !model.chat { model.openChat() } }
  }
}
