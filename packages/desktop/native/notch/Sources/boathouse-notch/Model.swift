// boathouse-notch: the crew in the notch. Protocol v2, one JSON object per line on stdin/stdout.
// Exits on {"v":2,"op":"quit"}, on SIGTERM/SIGINT, or when stdin closes, so the process is never left behind.
import AppKit
import DynamicNotchKit
import NotchCore
import SwiftUI

@main
enum Boot {
  static func main() {
    let args = CommandLine.arguments
    if let i = args.firstIndex(of: "--render") {
      guard args.count > i + 1, let o = args.firstIndex(of: "--out"), args.count > o + 1 else {
        FileHandle.standardError.write(Data("usage: boathouse-notch --render <fixture.json> --out <dir>\n".utf8))
        exit(2)
      }
      let code = MainActor.assumeIsolated { Render.run(fixture: args[i + 1], out: args[o + 1]) }
      exit(code)
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    MainActor.assumeIsolated {
      let model = NotchModel()
      model.start()
    }
    app.run()
  }
}

@MainActor
final class NotchModel: ObservableObject {
  @Published var crew: [CrewMember] = []
  @Published var voice = VoiceInfo()
  @Published var meeting = MeetingInfo()
  @Published var flash = ""
  @Published var status = ""
  @Published var reply = ""
  @Published var lines: [String] = []
  @Published var draft = ""
  @Published var chat = false
  @Published var thread = false
  /// The hover machine says the body shows.
  @Published var expanded = false
  /// The Bot whose Stop is armed ("Stop?").
  @Published var confirmStop: String?
  @Published var reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion

  /// --render only: a fixed clock, seconds into the mood (a done hop or a nudge is mid-play at ~0.55 / 0.1), and a row whose Stop button is shown.
  var renderTime: Date?
  var renderAge: Double?
  var renderHover: String?
  var now: Date { renderTime ?? Date() }

  var hideFullscreen = true
  var fallback = false
  var display = ""

  private var buf = Data()
  private var notch: DynamicNotch<ExpandedBody, CrewEar, StatusEar>?
  private var gen = 0
  private var reported: [Int] = []
  private var signals: [DispatchSourceSignal] = []
  private var keys: Any?
  private var textFocused = false
  private var bodySize: CGSize = .zero
  private var unsupported = false
  private var confirmTimer: Timer?
  private let driver = HoverDriver()

  var visible: Bool {
    !unsupported && (CrewLayout.hasContent(crew: crew, voice: voice, meeting: meeting, flash: flash, status: status) || chat)
  }

  var indicator: RightIndicator { CrewLayout.rightIndicator(crew: crew, voice: voice, meeting: meeting, flash: flash, status: status) }

  /// A character for this member. Motion stops with Reduce Motion; --render pins the clock.
  func mate(_ m: CrewMember, size: CGFloat) -> CrewmateView {
    CrewmateView(shape: m.shape, color: m.color, mood: m.mood, size: size, seed: CrewGeo.seed(m.id), animate: !reduceMotion, nudge: true, time: renderTime?.timeIntervalSinceReferenceDate, age: renderAge)
  }

  /// Bar color: the Bot's color while you talk, green while it talks, gray when nothing is live.
  var callTint: Color {
    guard voice.showsMate else { return .white }
    if !CallLook.barsLive(voice) { return .white.opacity(0.45) }
    return voice.phase == .speaking ? Color(red: 0x5E / 255, green: 0xD3 / 255, blue: 0xA6 / 255) : Color(hex: voice.color ?? CrewMember.defaultColor)
  }

  /// The talking Bot's character for a call, in the mood its phase and mute give.
  func callMate(size: CGFloat) -> CrewmateView {
    let v = voice
    return CrewmateView(shape: v.shape ?? .squircle, color: v.color ?? CrewMember.defaultColor, mood: CallLook.mood(v), size: size, seed: CrewGeo.seed(v.name ?? "call"), animate: !reduceMotion, nudge: false, time: renderTime?.timeIntervalSinceReferenceDate, age: renderAge)
  }

  /// One line for VoiceOver: who needs the owner, who works, who finished.
  var summary: String {
    var parts: [String] = []
    let needs = crew.filter { $0.state == .needs }
    if !needs.isEmpty { parts.append("\(needs.map(\.name).joined(separator: ", ")) \(needs.count == 1 ? "needs" : "need") you") }
    let working = crew.filter { $0.state == .running }
    if !working.isEmpty { parts.append("\(working.map(\.name).joined(separator: ", ")) working") }
    let done = crew.filter { $0.state == .done || $0.state == .error }
    if !done.isEmpty { parts.append("\(done.map(\.name).joined(separator: ", ")) finished") }
    if voice.shows { parts.append(Words.voiceLabel(voice.mode, muted: voice.muted)) }
    if meeting.active { parts.append("Recording a meeting") }
    if !flash.isEmpty { parts.append(flash) }
    if !status.isEmpty { parts.append(status) }
    return parts.isEmpty ? "Boathouse" : parts.joined(separator: ". ")
  }

  // MARK: lifecycle

  func start() {
    let n = DynamicNotch(hoverBehavior: DynamicNotchHoverBehavior(rawValue: 0), style: .notch) {
      ExpandedBody(model: self)
    } compactLeading: {
      CrewEar(model: self)
    } compactTrailing: {
      StatusEar(model: self)
    }
    notch = n
    motion(reduceMotion)
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in
        guard let self else { return }
        self.reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        self.motion(self.reduceMotion)
        self.apply()
      }
    }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in self?.apply() }
    }
    keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
      guard e.keyCode == 53, let self else { return e }
      var handled = false
      MainActor.assumeIsolated { handled = self.escape() }
      return handled ? nil : e
    }
    driver.model = self
    driver.start()
    listen()
    apply()
  }

  /// Esc: disarm a Stop, else close.
  private func escape() -> Bool {
    if confirmStop != nil { disarm(); return true }
    if chat || expanded { closeChat(); return true }
    return false
  }

  // MARK: hover and clicks

  func setExpanded(_ on: Bool) {
    guard on != expanded else { return }
    expanded = on
    if !on { chat = false; thread = false; textFocused = false }
    apply()
  }

  func pillTapped() {
    if let card = crew.first(where: { $0.state == .needs })?.approvalId { return openCard(card) }
    openChat()
  }

  func openChat() {
    chat = true
    send(["v": 2, "op": "openQuickChat"])
    driver.click()
    apply()
    NSApp.windows.first?.makeKey()
  }

  func closeChat() {
    chat = false
    thread = false
    textFocused = false
    driver.dismiss()
  }

  func setTextFocus(_ on: Bool) {
    textFocused = on
    driver.evaluate()
  }

  var isTextFocused: Bool { textFocused }

  func setBodySize(_ s: CGSize) {
    guard s != bodySize else { return }
    bodySize = s
    driver.evaluate()
  }

  // MARK: Stop confirm

  func tapStop(_ id: String) {
    if confirmStop == id {
      disarm()
      send(["v": 2, "op": "stopBot", "id": id])
      return
    }
    confirmStop = id
    confirmTimer?.invalidate()
    confirmTimer = Timer.scheduledTimer(withTimeInterval: HoverTiming.confirm, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.disarm() }
    }
    driver.evaluate()
  }

  private func disarm() {
    confirmTimer?.invalidate()
    confirmTimer = nil
    confirmStop = nil
    driver.evaluate()
  }

  var confirmArmed: Bool { confirmStop != nil }

  // MARK: commands

  func submit() {
    let t = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    draft = ""
    guard !t.isEmpty, t.count <= 400, t.unicodeScalars.allSatisfy({ $0.value >= 32 }) else { return }
    lines.append(t)
    send(["v": 2, "op": "submit", "text": t])
  }

  func emit(_ op: String) { send(["v": 2, "op": op]) }
  func openCard(_ id: String) { send(["v": 2, "op": "open", "id": id]) }
  func openBot(_ id: String) { send(["v": 2, "op": "openBot", "id": id]) }

  // MARK: input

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

  func handle(_ line: String) {
    guard let msg = Wire.decode(line) else { return }
    switch msg {
    case .quit: exit(0)
    case .versionMismatch:
      // Another protocol version: show nothing rather than guess.
      unsupported = true
      crew = []; voice = VoiceInfo(); meeting = MeetingInfo(); flash = ""; status = ""; chat = false
      driver.dismiss()
      apply()
    case .reply(let t):
      reply = t
      lines.append(t)
    case .flash(let t, let ms):
      flashTimer?.invalidate()
      flashTimer = nil
      flash = t
      if !t.isEmpty {
        flashTimer = Timer.scheduledTimer(withTimeInterval: ms / 1000, repeats: false) { [weak self] _ in
          Task { @MainActor in self?.flash = ""; self?.apply() }
        }
      }
      apply()
    case .status(let t):
      status = t
      apply()
    case .settings(let hide, let fall, let id):
      hideFullscreen = hide; fallback = fall; display = id
      apply()
    case .state(let s):
      unsupported = false
      take(s)
    }
  }

  private var flashTimer: Timer?

  func take(_ s: StateMsg) {
    let next = CrewLayout.ordered(previous: crew.map(\.id), crew: s.crew, frozen: expanded)
    if let id = confirmStop, !next.contains(where: { $0.id == id && $0.state == .running }) { disarm() }
    crew = next
    voice = s.voice
    meeting = s.meeting
    if !visible { chat = false; driver.dismiss() }
    apply()
  }

  // MARK: window

  private func motion(_ reduce: Bool) {
    guard let notch else { return }
    if reduce {
      let none = Animation.linear(duration: 0)
      notch.transitionConfiguration = .init(openingAnimation: none, closingAnimation: none, conversionAnimation: none, skipIntermediateHides: true)
    } else {
      // Expand and collapse share one spring: response 0.35, damping 0.85.
      let spring = Animation.spring(response: 0.35, dampingFraction: 0.85)
      notch.transitionConfiguration = .init(openingAnimation: spring, closingAnimation: spring, conversionAnimation: spring, skipIntermediateHides: true)
    }
  }

  private func apply() {
    gen += 1
    let g = gen
    let show = visible
    let open = expanded || chat
    Task { @MainActor in
      guard g == gen, let notch else { return }
      guard show, let screen = pick(), allowed(screen) else { await notch.hide(); seal(); return }
      guard g == gen else { return }
      driver.ensureFallback()
      if open { await notch.expand(on: screen) } else { await notch.compact(on: screen) }
      seal()
    }
  }

  func pick() -> NSScreen? {
    let all = NSScreen.screens
    if !display.isEmpty, let s = all.first(where: { screenId($0) == display }) { return s }
    return all.first(where: hasNotch) ?? all.first
  }

  private func allowed(_ s: NSScreen) -> Bool {
    // ponytail: menu-bar height stands in for full-screen. A Mac that always hides the menu bar hides the pill too.
    // An open mic must be visible, so a status ignores both the full-screen and the no-notch settings.
    if !status.isEmpty { return true }
    if hideFullscreen && s.frame.maxY - s.visibleFrame.maxY < 1 { return false }
    if !hasNotch(s) && !fallback { return false }
    return true
  }

  /// The visible pill and body in the chosen screen's own coordinates, for the hover machine.
  func rects() -> (pill: CGRect, body: CGRect)? {
    guard visible, let s = pick(), allowed(s) else { return nil }
    let notch = NotchGeometry.notchRect(frame: s.frame, auxLeftWidth: s.auxiliaryTopLeftArea?.width, auxRightWidth: s.auxiliaryTopRightArea?.width, safeTop: s.safeAreaInsets.top, menubar: s.frame.maxY - s.visibleFrame.maxY)
    let pill = NotchGeometry.pillRect(notch: notch, left: EarLayout.leftWidth(crew, voice: voice), right: EarLayout.rightWidth(indicator))
    let body = expanded && bodySize.width > 0 ? NotchGeometry.expandedRect(notch: notch, content: bodySize) : CGRect.null
    return (pill, body)
  }

  /// sharingType .none on every panel so ScreenCaptureKit and window lists skip them.
  private func seal() {
    for w in NSApp.windows {
      w.sharingType = .none
      w.hasShadow = false
      w.hidesOnDeactivate = false
      w.acceptsMouseMovedEvents = true
      w.collectionBehavior.formUnion([.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle])
    }
    driver.evaluate()
    let ids = NSApp.windows.map(\.windowNumber).filter { $0 > 0 }
    guard NSApp.windows.allSatisfy({ $0.sharingType == .none }), ids != reported, !ids.isEmpty else { return }
    reported = ids
    send(["v": 2, "op": "ready", "sharing": "none", "windows": ids])
  }

  private func send(_ obj: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(obj), let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    var line = data
    line.append(0x0A)
    FileHandle.standardOutput.write(line)
  }
}

func hasNotch(_ s: NSScreen) -> Bool {
  s.auxiliaryTopLeftArea?.width != nil && s.auxiliaryTopRightArea?.width != nil
}
func screenId(_ s: NSScreen) -> String {
  (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.stringValue ?? ""
}

/// Drives the pure HoverMachine from NSEvent monitors. No polling: one timer exists only while a dwell or a grace is running,
/// plus a slow safety tick while the body is open (in case a pointer event is missed).
@MainActor
final class HoverDriver {
  weak var model: NotchModel?
  private var machine = HoverMachine()
  private var monitors: [Any] = []
  private var wakeTimer: Timer?
  private var safety: Timer?
  private var fallback: Timer?
  private var needsFallback = false

  func start() {
    let mask: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .leftMouseDown, .leftMouseUp, .rightMouseDown]
    let global = NSEvent.addGlobalMonitorForEvents(matching: mask) { [weak self] _ in MainActor.assumeIsolated { self?.evaluate() } }
    let local = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak self] e in
      MainActor.assumeIsolated { self?.evaluate() }
      return e
    }
    if let global { monitors.append(global) }
    if let local { monitors.append(local) }
    needsFallback = global == nil
  }

  /// Monitors unavailable: a timer stands in, and only while the notch is visible.
  func ensureFallback() {
    guard needsFallback, fallback == nil else { return }
    fallback = Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.evaluate() } }
  }

  func click() {
    machine.click()
    evaluate()
  }

  func dismiss() {
    machine.dismiss()
    evaluate()
  }

  func evaluate() {
    guard let model else { return }
    guard let r = model.rects() else {
      machine = HoverMachine()
      fallback?.invalidate(); fallback = nil
      wakeTimer?.invalidate(); wakeTimer = nil
      safety?.invalidate(); safety = nil
      model.setExpanded(false)
      return
    }
    let input = HoverInput(
      point: NSEvent.mouseLocation, now: ProcessInfo.processInfo.systemUptime, pill: r.pill, expanded: r.body,
      textFocused: model.isTextFocused, mouseDown: NSEvent.pressedMouseButtons & 1 != 0, confirmArmed: model.confirmArmed)
    let out = machine.step(input)
    model.setExpanded(out.showExpanded || model.chat)
    for w in NSApp.windows where w.ignoresMouseEvents != out.ignoresMouse { w.ignoresMouseEvents = out.ignoresMouse } // also catches a fresh panel
    wakeTimer?.invalidate()
    wakeTimer = nil
    if let at = machine.wake {
      let wait = max(0.005, at - ProcessInfo.processInfo.systemUptime)
      wakeTimer = Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.evaluate() } }
    }
    if out.showExpanded, safety == nil {
      safety = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.evaluate() } }
    } else if !out.showExpanded {
      safety?.invalidate(); safety = nil
    }
  }
}
