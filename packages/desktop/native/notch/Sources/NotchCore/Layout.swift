// Pure layout and wording for the notch: which rows show where, how wide the ears are, where the pill is on screen.
import CoreGraphics
import Foundation

public enum CrewSection: Sendable { case needs, working, finished }

public struct SectionRows: Equatable, Sendable {
  public var rows: [CrewMember]
  /// Rows hidden behind "+N more".
  public var more: Int
}

public struct Sections: Equatable, Sendable {
  public var needs: SectionRows
  public var working: SectionRows
  public var finished: SectionRows
  public var isEmpty: Bool { needs.rows.isEmpty && working.rows.isEmpty && finished.rows.isEmpty }
}

public enum RightIndicator: Equatable, Sendable {
  case none
  /// A flash line (no dot) or the dictation status (red dot). Transient, so it wins.
  case text(String, dot: Bool)
  /// "Needs you" in butter; the count is the approvals waiting.
  case needs(Int)
  case voice(level: Double?, live: Bool)
  case meeting(startedAt: Double?)
  /// "Working" and how many Bots are working.
  case work(bots: Int)
  /// "Done" (or "Error" when a finished run failed and none succeeded) while a finished card is on show.
  case finished(error: Bool)
}

public enum CrewLayout {
  public static let maxRows = 4

  public static func section(of m: CrewMember) -> CrewSection {
    switch m.state {
    case .needs: return .needs
    case .running: return .working
    case .done, .error: return .finished
    }
  }

  /// While the body is open rows keep their place; only an added or removed row re-sorts.
  public static func ordered(previous: [String], crew: [CrewMember], frozen: Bool) -> [CrewMember] {
    guard frozen, Set(previous) == Set(crew.map(\.id)) else { return crew }
    let at = Dictionary(uniqueKeysWithValues: previous.enumerated().map { ($1, $0) })
    return crew.sorted { (at[$0.id] ?? 0) < (at[$1.id] ?? 0) }
  }

  public static func sections(_ crew: [CrewMember]) -> Sections {
    func rows(_ s: CrewSection) -> SectionRows {
      let all = crew.filter { section(of: $0) == s }
      return SectionRows(rows: Array(all.prefix(maxRows)), more: max(0, all.count - maxRows))
    }
    return Sections(needs: rows(.needs), working: rows(.working), finished: rows(.finished))
  }

  public static func rightIndicator(crew: [CrewMember], voice: VoiceInfo, meeting: MeetingInfo, flash: String = "", status: String = "") -> RightIndicator {
    if !flash.isEmpty { return .text(flash, dot: false) }
    if !status.isEmpty { return .text(status, dot: true) }
    let needs = crew.reduce(0) { $0 + ($1.state == .needs ? $1.approvals : 0) }
    if needs > 0 { return .needs(needs) }
    if voice.shows { return .voice(level: voice.level, live: voice.mode == .call || voice.mode == .dictating || voice.mode == .listening) }
    if meeting.active { return .meeting(startedAt: meeting.startedAt) }
    let running = crew.filter { $0.state == .running }
    if !running.isEmpty { return .work(bots: running.count) }
    let finished = crew.filter { $0.state == .done || $0.state == .error }
    if !finished.isEmpty { return .finished(error: !finished.contains { $0.state == .done }) }
    return .none
  }

  public static func hasContent(crew: [CrewMember], voice: VoiceInfo, meeting: MeetingInfo, flash: String, status: String) -> Bool {
    !crew.isEmpty || voice.shows || meeting.active || !flash.isEmpty || !status.isEmpty
  }
}

public enum Words {
  /// m:ss, or h:mm:ss past an hour.
  public static func clock(startedAtMs: Double?, now: Date) -> String {
    guard let at = startedAtMs, at > 0 else { return "0:00" }
    let s = max(0, Int(now.timeIntervalSince1970 - at / 1000))
    return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
  }

  /// "now", "2m", "1h": how long since a run finished, for "Finished · 2m".
  public static func since(endedAtMs: Double?, now: Date) -> String {
    guard let at = endedAtMs else { return "" }
    let s = max(0, Int(now.timeIntervalSince1970 - at / 1000))
    if s < 60 { return "now" }
    return s < 3600 ? "\(s / 60)m" : "\(s / 3600)h"
  }

  public static func ago(endedAtMs: Double?, now: Date) -> String {
    guard let at = endedAtMs else { return "" }
    let s = max(0, Int(now.timeIntervalSince1970 - at / 1000))
    if s < 60 { return "just now" }
    return s < 3600 ? "\(s / 60)m ago" : "\(s / 3600)h ago"
  }

  public static func voiceLabel(_ m: VoiceMode, muted: Bool) -> String {
    switch m {
    case .off, .wakeArmed: return ""
    case .listening: return "Listening…"
    case .speaking: return "Speaking"
    case .dictating: return "Dictating"
    case .call: return muted ? "On a call, muted" : "On a call"
    }
  }
}

/// How a call reads: the Bot's mood, the status word and the line under it, from the phase and mute.
public enum CallLook {
  /// Muted is sleepy; listening and thinking are the thinking face; speaking is happy; ended is done.
  public static func mood(_ v: VoiceInfo) -> MateMood {
    if v.phase == .ended { return .done }
    if v.muted { return .sleepy }
    switch v.phase ?? (v.mode == .speaking ? .speaking : .listening) {
    case .listening, .thinking: return .thinking
    case .speaking: return .happy
    case .ended: return .done
    }
  }

  public static func status(_ v: VoiceInfo) -> String {
    if v.phase == .ended { return "Call ended" }
    if v.muted { return "Muted" }
    switch v.phase ?? (v.mode == .speaking ? .speaking : .listening) {
    case .listening: return "Listening"
    case .thinking: return "Thinking"
    case .speaking: return "Speaking"
    case .ended: return "Call ended"
    }
  }

  /// The line under the header: what the Bot is saying, what was heard, or the plain state when nothing is.
  public static func line(_ v: VoiceInfo) -> String? {
    if v.phase == .ended { return "The call is in the voice thread." }
    if v.muted { return "Mic is off. Unmute to keep talking." }
    return v.caption ?? v.partial.map { "You: \($0)" }
  }

  /// Bars show life only while the mic or the Bot is live.
  public static func barsLive(_ v: VoiceInfo) -> Bool { v.phase != .ended && !v.muted }
}

/// Where things are on screen. Coordinates are the screen's own (bottom-left origin), so each display uses its own frame.
public enum NotchGeometry {
  /// DynamicNotchKit insets each ear by 8 pt and pads the black shape by 6 pt a side when collapsed, 15 pt when expanded.
  public static let earInset: CGFloat = 8
  public static let compactPad: CGFloat = 6
  public static let expandedPad: CGFloat = 15
  public static let bottomInset: CGFloat = 15
  /// Width of the notch DynamicNotchKit assumes on a display with none.
  public static let fakeNotchWidth: CGFloat = 300

  public static func notchRect(frame: CGRect, auxLeftWidth: CGFloat?, auxRightWidth: CGFloat?, safeTop: CGFloat, menubar: CGFloat) -> CGRect {
    if let l = auxLeftWidth, let r = auxRightWidth {
      let w = frame.width - l - r
      return CGRect(x: frame.midX - w / 2, y: frame.maxY - safeTop, width: w, height: safeTop)
    }
    return CGRect(x: frame.midX - fakeNotchWidth / 2, y: frame.maxY - menubar, width: fakeNotchWidth, height: menubar)
  }

  /// The visible collapsed pill: notch plus both ears (content widths, without the inset) plus padding. Nothing wider.
  public static func pillRect(notch: CGRect, left: CGFloat, right: CGFloat) -> CGRect {
    let l = left + earInset, r = right + earInset
    return CGRect(x: notch.minX - l - compactPad, y: notch.minY, width: l + notch.width + r + 2 * compactPad, height: notch.height)
  }

  /// The visible expanded body for measured content: centered, top flush with the screen.
  public static func expandedRect(notch: CGRect, content: CGSize) -> CGRect {
    let w = max(content.width + 2 * expandedPad, notch.width) + 2 * expandedPad
    let h = notch.height + content.height + bottomInset
    return CGRect(x: notch.midX - w / 2, y: notch.maxY - h, width: w, height: h)
  }
}

public enum EarLayout {
  /// Collapsed characters are 16 pt, overlapping by 3 pt like a crew in a boat.
  public static let mateSize: CGFloat = 16
  public static let step: CGFloat = 13
  public static let maxShown = 3
  public static let moreWidth: CGFloat = 20

  public static func shown(_ crew: [CrewMember]) -> (mates: [CrewMember], more: Int) {
    (Array(crew.prefix(maxShown)), max(0, crew.count - maxShown))
  }

  /// A call that names its Bot shows that Bot's character alone in the left ear (20 pt).
  public static let callSize: CGFloat = 20

  public static func leftWidth(_ crew: [CrewMember], voice: VoiceInfo = VoiceInfo()) -> CGFloat {
    if voice.showsMate { return callSize }
    let s = shown(crew)
    guard !s.mates.isEmpty else { return 0 }
    return mateSize + step * CGFloat(s.mates.count - 1) + (s.more > 0 ? moreWidth : 0)
  }

  /// The words in the right ear, or nil when it shows something else.
  public static func words(_ i: RightIndicator) -> String? {
    switch i {
    case .needs: return "Needs you"
    case .work(let n): return n > 1 ? "Working \(n)" : "Working"
    case .finished(let e): return e ? "Error" : "Done"
    default: return nil
    }
  }

  public static func rightWidth(_ i: RightIndicator) -> CGFloat {
    switch i {
    case .none: return 0
    case .text(let t, let dot): return min(230, (dot ? 14 : 0) + 6.3 * CGFloat(t.count) + 6)
    case .needs(let n): return 6.6 * 9 + 8 + (n > 1 ? 16 : 0)
    case .voice: return 40
    case .meeting: return 54
    case .work, .finished: return 6.6 * CGFloat(words(i)?.count ?? 0) + 8
    }
  }
}
