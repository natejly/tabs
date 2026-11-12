// Protocol v2: JSON lines. Everything is validated field by field; anything that fails is dropped.
// A message with another version decodes to .versionMismatch so the helper can fail safe to hidden.
import Foundation

public enum CrewState: String, Sendable { case needs, error, running, done }
public enum VoiceMode: String, Sendable { case off, listening, speaking, call, dictating, wakeArmed = "wake-armed" }

public struct CrewMember: Equatable, Identifiable, Sendable {
  public var id: String
  public var name: String
  /// The Crewmate: shape, rim/eye color (#rrggbb) and mood. Old senders omit them; decoding then falls back to a lavender squircle and the mood of `state`.
  public var shape: MateShape
  public var color: String
  public var mood: MateMood
  public var state: CrewState
  public var phrase: String
  public var startedAt: Double?
  public var endedAt: Double?
  public var workers: Int
  public var approvalId: String?
  public var approvals: Int

  public static let defaultColor = "#8E8CF8"

  /// The mood a state shows.
  public static func mood(of s: CrewState) -> MateMood {
    switch s {
    case .running: return .working
    case .needs: return .waiting
    case .error: return .error
    case .done: return .done
    }
  }

  public init(id: String, name: String, shape: MateShape = .squircle, color: String = CrewMember.defaultColor, mood: MateMood? = nil, state: CrewState, phrase: String, startedAt: Double? = nil, endedAt: Double? = nil, workers: Int = 0, approvalId: String? = nil, approvals: Int = 0) {
    self.id = id; self.name = name; self.shape = shape; self.color = color; self.mood = mood ?? CrewMember.mood(of: state); self.state = state; self.phrase = phrase
    self.startedAt = startedAt; self.endedAt = endedAt; self.workers = workers; self.approvalId = approvalId; self.approvals = approvals
  }
}

/// Where a call is. `ended` holds the notch for a moment after hang-up. Old senders omit it (the call is then listening or speaking by `mode`).
public enum CallPhase: String, Sendable { case listening, thinking, speaking, ended }

public struct VoiceInfo: Equatable, Sendable {
  public var mode: VoiceMode = .off
  public var muted = false
  public var level: Double?
  public var partial: String?
  /// Call fields, all optional: the talking Bot's name and Crewmate, the phase, what it is saying (<= 80 chars) and when the call began (ms).
  public var phase: CallPhase?
  public var name: String?
  public var shape: MateShape?
  public var color: String?
  public var caption: String?
  public var startedAt: Double?
  public init(mode: VoiceMode = .off, muted: Bool = false, level: Double? = nil, partial: String? = nil, phase: CallPhase? = nil, name: String? = nil, shape: MateShape? = nil, color: String? = nil, caption: String? = nil, startedAt: Double? = nil) {
    self.mode = mode; self.muted = muted; self.level = level; self.partial = partial
    self.phase = phase; self.name = name; self.shape = shape; self.color = color; self.caption = caption; self.startedAt = startedAt
  }
  /// A call from a sender that named its Bot: the notch draws that Bot's Crewmate.
  public var showsMate: Bool { (mode == .call || mode == .speaking) && shape != nil && color != nil }
  /// wake-armed alone is ambient: it never shows the pill.
  public var shows: Bool { mode != .off && mode != .wakeArmed }
}

public struct MeetingInfo: Equatable, Sendable {
  public var recording = false
  public var transcribing = false
  public var startedAt: Double?
  public init(recording: Bool = false, transcribing: Bool = false, startedAt: Double? = nil) {
    self.recording = recording; self.transcribing = transcribing; self.startedAt = startedAt
  }
  public var active: Bool { recording || transcribing }
}

public struct StateMsg: Equatable, Sendable {
  public var voice: VoiceInfo
  public var meeting: MeetingInfo
  public var crew: [CrewMember]
}

public enum Incoming: Equatable, Sendable {
  case state(StateMsg)
  case settings(hideFullscreen: Bool, fallback: Bool, display: String)
  case reply(String)
  case flash(String, ms: Double)
  case status(String)
  case quit
  /// A well-formed line of another protocol version: show nothing.
  case versionMismatch
}

public enum Wire {
  public static let version = 2
  public static let maxCrew = 6
  static let maxLine = 16_384

  public static func decode(_ line: String) -> Incoming? {
    guard line.utf8.count <= maxLine, let data = line.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let op = obj["op"] as? String, let v = int(obj["v"]) else { return nil }
    if v != version { return .versionMismatch }
    switch op {
    case "quit": return .quit
    case "reply":
      guard let t = text(obj["text"], 400) else { return nil }
      return .reply(t)
    case "flash":
      guard let ms = num(obj["ms"]), ms >= 0 else { return nil }
      let raw = obj["text"] as? String ?? ""
      if raw.isEmpty { return .flash("", ms: 0) }
      guard let t = text(raw, 400) else { return nil }
      return .flash(t, ms: min(ms, 120_000))
    case "status":
      guard let t = obj["text"] as? String, t.count <= 80, !hasControl(t) else { return nil }
      return .status(t.trimmingCharacters(in: .whitespaces))
    case "settings":
      guard let hide = obj["hideFullscreen"] as? Bool, let fall = obj["fallback"] as? Bool,
            let id = obj["display"] as? String, id.count <= 16, id.allSatisfy(\.isNumber) else { return nil }
      return .settings(hideFullscreen: hide, fallback: fall, display: id)
    case "state": return state(obj).map(Incoming.state)
    default: return nil
    }
  }

  static func state(_ o: [String: Any]) -> StateMsg? {
    guard let vo = o["voice"] as? [String: Any], let voice = voice(vo),
          let mo = o["meeting"] as? [String: Any], let meeting = meeting(mo),
          let raw = o["crew"] as? [Any], raw.count <= maxCrew else { return nil }
    var crew: [CrewMember] = []
    for item in raw {
      guard let d = item as? [String: Any], let m = member(d), !crew.contains(where: { $0.id == m.id }) else { return nil }
      crew.append(m)
    }
    return StateMsg(voice: voice, meeting: meeting, crew: crew)
  }

  static func voice(_ o: [String: Any]) -> VoiceInfo? {
    guard let mode = (o["mode"] as? String).flatMap(VoiceMode.init(rawValue:)) else { return nil }
    var v = VoiceInfo(mode: mode)
    if let m = o["muted"] { guard let b = m as? Bool, !(m is NSNull) else { return nil }; v.muted = b }
    if let l = o["level"] { guard let n = num(l), n >= 0, n <= 1 else { return nil }; v.level = n }
    if let p = o["partial"] { guard let t = p as? String, !t.isEmpty, t.count <= 80, !hasControl(t) else { return nil }; v.partial = t }
    if let c = o["caption"] { guard let t = c as? String, !t.isEmpty, t.count <= 80, !hasControl(t) else { return nil }; v.caption = t }
    if let n = o["name"] { guard let t = text(n, 60) else { return nil }; v.name = t }
    if let c = o["color"] { guard let h = c as? String, isHex(h) else { return nil }; v.color = h }
    if let t = o["startedAt"] { guard let at = optTime(t) else { return nil }; v.startedAt = at.value }
    // An unknown phase or shape (a newer sender) takes the default instead of dropping the state.
    v.phase = (o["phase"] as? String).flatMap(CallPhase.init(rawValue:))
    v.shape = (o["shape"] as? String).flatMap(MateShape.init(rawValue:))
    return v
  }

  static func meeting(_ o: [String: Any]) -> MeetingInfo? {
    guard let rec = o["recording"] as? Bool, let tr = o["transcribing"] as? Bool, let at = optTime(o["startedAt"]) else { return nil }
    return MeetingInfo(recording: rec, transcribing: tr, startedAt: at.value)
  }

  static func member(_ o: [String: Any]) -> CrewMember? {
    guard let id = o["id"] as? String, id.count <= 128, !id.isEmpty, id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "_:.-".contains($0)) }),
          let name = text(o["name"], 60), let phrase = text(o["phrase"], 80),
          let state = (o["state"] as? String).flatMap(CrewState.init(rawValue:)),
          let started = optTime(o["startedAt"]), let ended = optTime(o["endedAt"]),
          let workers = int(o["workers"]), workers >= 0, workers <= 1_000_000,
          let approvals = int(o["approvals"]), approvals >= 0, approvals <= 1_000_000 else { return nil }
    // Crewmate fields are optional: a missing one takes its default, a present-but-malformed color drops the member. An unknown shape or mood (a newer sender) takes the default.
    var color = CrewMember.defaultColor
    if let c = o["color"] ?? (o["avatar"] as? [String: Any])?["color"] { guard let c = c as? String, isHex(c) else { return nil }; color = c }
    let shape = (o["shape"] as? String).flatMap(MateShape.init(rawValue:)) ?? .squircle
    let mood = (o["mood"] as? String).flatMap(MateMood.init(rawValue:)) ?? CrewMember.mood(of: state)
    var card: String?
    if !(o["approvalId"] is NSNull), o["approvalId"] != nil {
      guard let c = o["approvalId"] as? String, c.count <= 128, !c.isEmpty, c.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "_:-".contains($0)) }), approvals > 0 else { return nil }
      card = c
    }
    if state == .needs && approvals == 0 { return nil }
    return CrewMember(id: id, name: name, shape: shape, color: color, mood: mood, state: state, phrase: phrase, startedAt: started.value, endedAt: ended.value, workers: workers, approvalId: card, approvals: approvals)
  }

  // MARK: helpers

  static func hasControl(_ s: String) -> Bool {
    s.unicodeScalars.contains { $0.value < 32 || ($0.value >= 0x7f && $0.value <= 0x9f) || $0.value == 0x2028 || $0.value == 0x2029 }
  }
  static func text(_ v: Any?, _ max: Int) -> String? {
    guard let s = v as? String else { return nil }
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, t.count <= max, !hasControl(t) else { return nil }
    return t
  }
  static func isHex(_ s: String) -> Bool { s.count == 7 && s.first == "#" && s.dropFirst().allSatisfy(\.isHexDigit) }
  static func num(_ v: Any?) -> Double? {
    guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
    let d = n.doubleValue
    return d.isFinite ? d : nil
  }
  static func int(_ v: Any?) -> Int? {
    guard let d = num(v), d == d.rounded(), abs(d) <= 1e15 else { return nil }
    return Int(d)
  }
  struct TimeOpt { var value: Double? }
  /// null or absent -> TimeOpt(nil); a bad value -> nil.
  static func optTime(_ v: Any?) -> TimeOpt? {
    if v == nil || v is NSNull { return TimeOpt(value: nil) }
    guard let n = num(v), n >= 0, n <= 1e15 else { return nil }
    return TimeOpt(value: n)
  }
}
