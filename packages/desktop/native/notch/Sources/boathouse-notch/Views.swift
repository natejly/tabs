// SwiftUI for the notch: the two ears (collapsed) and the expanded body. The same views draw the live window and the --render PNGs.
import NotchCore
import SwiftUI

private let dim = Color.white.opacity(0.62)
/// The "needs you" color: the Crewmate butter.
private let butter = Color(red: 0xF4 / 255, green: 0xC6 / 255, blue: 0x4E / 255)
private let red = Color(red: 1, green: 0.27, blue: 0.23)
private let rowHeight: CGFloat = 40
let bodyWidth: CGFloat = 340

// MARK: collapsed

/// Left ear: up to three tiny Crewmates, overlapping like a crew in a boat, each in its mood. The first (needs you, then error, running, done) sits on top.
struct CrewEar: View {
  @ObservedObject var model: NotchModel

  var body: some View {
    let s = EarLayout.shown(model.crew)
    let w = EarLayout.leftWidth(model.crew, voice: model.voice)
    ZStack(alignment: .leading) {
      if model.voice.showsMate { model.callMate(size: EarLayout.callSize) }
      if !model.voice.showsMate {
        ForEach(Array(s.mates.enumerated().reversed()), id: \.element.id) { i, m in
          model.mate(m, size: EarLayout.mateSize).offset(x: CGFloat(i) * EarLayout.step)
        }
      }
      if s.more > 0 && !model.voice.showsMate {
        Text("+\(s.more)").font(.system(size: 11, weight: .semibold, design: .rounded)).foregroundStyle(.white)
          .frame(width: EarLayout.moreWidth).offset(x: w - EarLayout.moreWidth)
      }
    }
    .frame(width: w, height: model.voice.showsMate ? EarLayout.callSize : EarLayout.mateSize, alignment: .leading)
    .contentShape(Rectangle())
    .onTapGesture { model.pillTapped() }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(model.summary)
    .accessibilityAddTraits(.isButton)
  }
}

/// Right ear: one compact indicator, by priority. Words first: "Needs you" (butter), "Working 2", "Done".
struct StatusEar: View {
  @ObservedObject var model: NotchModel

  var body: some View {
    let ind = model.indicator
    Group {
      switch ind {
      case .none: Color.clear.frame(width: 0, height: 16)
      case .text(let t, let dot):
        HStack(spacing: 5) {
          if dot { Circle().fill(red).frame(width: 6, height: 6) }
          Text(t).font(.system(size: 11)).lineLimit(1).foregroundStyle(.white)
        }
      case .needs(let n):
        HStack(spacing: 4) {
          Text(EarLayout.words(ind) ?? "").font(.system(size: 11, weight: .semibold)).foregroundStyle(butter)
          if n > 1 { Text("\(n > 99 ? "99+" : "\(n)")").font(.system(size: 11, weight: .semibold, design: .monospaced)).foregroundStyle(butter) }
        }
      case .voice(let level, let live):
        HStack(spacing: 5) {
          Bars(level: level, reduceMotion: model.reduceMotion, fixed: model.renderTime != nil, tint: model.callTint).frame(width: 22, height: 14)
          if live && !model.voice.showsMate { Circle().fill(red).frame(width: 6, height: 6) }
        }
      case .meeting(let at):
        HStack(spacing: 5) {
          Circle().fill(red).frame(width: 6, height: 6)
          Clock(startedAt: at, model: model, size: 11)
        }
      case .work:
        Text(EarLayout.words(ind) ?? "").font(.system(size: 11, weight: .medium)).foregroundStyle(.white)
      case .finished(let error):
        Text(EarLayout.words(ind) ?? "").font(.system(size: 11, weight: .medium)).foregroundStyle(error ? red : .white.opacity(0.85))
      }
    }
    .lineLimit(1)
    .fixedSize()
    .frame(width: EarLayout.rightWidth(ind), alignment: .center)
    .contentShape(Rectangle())
    .onTapGesture { model.pillTapped() }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(model.summary)
    .accessibilityAddTraits(.isButton)
  }
}

/// m:ss, ticking once a second.
struct Clock: View {
  var startedAt: Double?
  @ObservedObject var model: NotchModel
  var size: CGFloat
  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { ctx in
      Text(Words.clock(startedAtMs: startedAt, now: model.renderTime ?? ctx.date))
        .font(.system(size: size, design: .monospaced)).monospacedDigit().foregroundStyle(.white)
    }
  }
}

/// Five bars. A level drives them directly; without one they sway gently (still when motion is reduced).
struct Bars: View {
  var level: Double?
  var reduceMotion: Bool
  var fixed: Bool
  var tint: Color = .white
  private static let shape: [Double] = [0.55, 0.85, 1, 0.75, 0.5]

  var body: some View {
    if level == nil && !reduceMotion && !fixed {
      TimelineView(.animation(minimumInterval: 1.0 / 12)) { ctx in draw(ctx.date.timeIntervalSinceReferenceDate) }
    } else {
      draw(nil)
    }
  }

  private func draw(_ t: Double?) -> some View {
    HStack(spacing: 2) {
      ForEach(0..<5, id: \.self) { i in
        let h: Double = {
          if let l = level { return 0.18 + 0.82 * l * Self.shape[i] }
          if let t { return 0.3 + 0.25 * (1 + sin(t * 3 + Double(i) * 0.9)) / 2 * Self.shape[i] }
          return 0.3 + 0.1 * Self.shape[i]
        }()
        Capsule().fill(tint).frame(width: 2.5, height: 14 * h).frame(height: 14, alignment: .center)
      }
    }
    .animation(.easeOut(duration: 0.15), value: level)
  }
}

// MARK: expanded

/// Rows and blocks arrive 6 pt low and transparent, 30 ms apart, when the body opens; instant with Reduce Motion.
struct Enter: ViewModifier {
  var index: Int
  @ObservedObject var model: NotchModel
  func body(content: Content) -> some View {
    let on = model.expanded || model.renderTime != nil || model.reduceMotion
    content
      .opacity(on ? 1 : 0)
      .offset(y: on ? 0 : 6)
      .animation(model.reduceMotion ? nil : (model.expanded ? .easeOut(duration: 0.22).delay(0.03 * Double(index)) : .easeIn(duration: 0.08)), value: model.expanded)
  }
}
extension View { func enter(_ i: Int, _ model: NotchModel) -> some View { modifier(Enter(index: i, model: model)) } }

struct PillButton: View {
  var title: String
  var label: String
  var tint: Color = .white
  var action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(title).font(.system(size: 11, weight: .semibold)).foregroundStyle(tint)
        .padding(.horizontal, 8).padding(.vertical, 3)
        .background(Capsule().fill(tint.opacity(0.18)))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

struct CrewRow: View {
  var member: CrewMember
  @ObservedObject var model: NotchModel
  @State private var hovering = false

  var body: some View {
    HStack(spacing: 10) {
      model.mate(member, size: 24).frame(width: 24, height: 24)
      VStack(alignment: .leading, spacing: 1) {
        HStack(spacing: 5) {
          Text(member.name).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
          if member.state == .running && member.workers > 0 {
            Text("+\(member.workers) \(member.workers == 1 ? "worker" : "workers")").font(.system(size: 9, weight: .medium)).foregroundStyle(dim)
              .padding(.horizontal, 5).padding(.vertical, 1).background(Capsule().fill(Color.white.opacity(0.12))).fixedSize()
          }
        }
        Text(detail).font(.system(size: 11)).foregroundStyle(member.state == .needs ? butter : dim).lineLimit(1).truncationMode(.tail)
      }
      Spacer(minLength: 4)
      trailing
    }
    .frame(width: bodyWidth, height: rowHeight)
    .contentShape(Rectangle())
    .onHover { hovering = $0 }
    .onTapGesture { tap() }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("\(member.state == .needs ? "\(member.name) needs you" : member.name). \(detail)")
    .accessibilityAddTraits(.isButton)
    .accessibilityAction { tap() }
  }

  private var detail: String {
    switch member.state {
    case .done: return "Finished · \(Words.since(endedAtMs: member.endedAt, now: model.now))"
    case .error: return "\(member.phrase) · \(Words.since(endedAtMs: member.endedAt, now: model.now))"
    default: return member.phrase
    }
  }

  private func tap() {
    if member.state == .needs, let id = member.approvalId { model.openCard(id) } else { model.openBot(member.id) }
  }

  @ViewBuilder private var trailing: some View {
    switch member.state {
    case .needs:
      HStack(spacing: 6) {
        if member.approvals > 1 { Text("\(member.approvals)").font(.system(size: 11, weight: .semibold, design: .monospaced)).foregroundStyle(butter) }
        PillButton(title: "Open", label: "Open the approval for \(member.name)", tint: butter) { tap() }
      }
    case .running:
      HStack(spacing: 6) {
        Clock(startedAt: member.startedAt, model: model, size: 11).foregroundStyle(dim)
        if hovering || model.confirmStop == member.id || model.renderHover == member.id {
          let armed = model.confirmStop == member.id
          PillButton(title: armed ? "Stop?" : "Stop", label: armed ? "Confirm stop \(member.name)" : "Stop \(member.name)", tint: armed ? red : .white) { model.tapStop(member.id) }
        }
        PillButton(title: "Open", label: "Open \(member.name)") { tap() }
      }
    case .done, .error:
      PillButton(title: "Open", label: "Open \(member.name)") { tap() }
    }
  }
}

/// The expanded call, when the sender named its Bot: the character, who and how long, level, Mute and End, and the live caption line.
struct CallBlock: View {
  @ObservedObject var model: NotchModel
  var body: some View {
    let v = model.voice
    let ended = v.phase == .ended
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 12) {
        model.callMate(size: 36).frame(width: 36, height: 36)
        VStack(alignment: .leading, spacing: 1) {
          Text(v.name ?? "Call").font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
          HStack(spacing: 4) {
            Text("\(CallLook.status(v)) ·").font(.system(size: 12)).foregroundStyle(dim)
            Clock(startedAt: v.startedAt, model: model, size: 12).opacity(0.62)
          }
        }
        Spacer(minLength: 4)
        Bars(level: v.level, reduceMotion: model.reduceMotion, fixed: model.renderTime != nil, tint: model.callTint).frame(width: 22, height: 14)
        if !ended {
          PillButton(title: v.muted ? "Unmute" : "Mute", label: v.muted ? "Unmute the microphone" : "Mute the microphone", tint: v.muted ? butter : .white) { model.emit("mute") }
          PillButton(title: "End", label: "End the call", tint: Color(hex: v.color ?? CrewMember.defaultColor)) { model.emit("end") }
        }
      }
      if let line = CallLook.line(v) {
        Text(line).font(.system(size: 13)).foregroundStyle(.white).lineLimit(2).fixedSize(horizontal: false, vertical: true)
          .frame(width: bodyWidth - 24, alignment: .leading).padding(.horizontal, 12).padding(.vertical, 8)
          .background(RoundedRectangle(cornerRadius: 12).fill(Color.white.opacity(0.09)))
          .accessibilityLabel("Caption: \(line)")
      }
    }
    .frame(width: bodyWidth, alignment: .leading)
    .accessibilityElement(children: .contain)
  }
}

struct VoiceBlock: View {
  @ObservedObject var model: NotchModel
  var body: some View {
    if model.voice.showsMate { CallBlock(model: model) } else { legacy }
  }
  private var legacy: some View {
    let v = model.voice
    return VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        Bars(level: v.level, reduceMotion: model.reduceMotion, fixed: model.renderTime != nil).frame(width: 22, height: 14)
        Text(Words.voiceLabel(v.mode, muted: v.muted)).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white)
        Spacer(minLength: 4)
        if v.mode == .call || v.mode == .speaking {
          PillButton(title: v.muted ? "Unmute" : "Mute", label: v.muted ? "Unmute the microphone" : "Mute the microphone") { model.emit("mute") }
          PillButton(title: "End", label: "End the call", tint: red) { model.emit("end") }
        }
      }
      if let p = v.partial {
        Text("“\(p)”").font(.system(size: 11)).foregroundStyle(dim).lineLimit(1).truncationMode(.head)
      }
    }
    .frame(width: bodyWidth, alignment: .leading)
    .accessibilityElement(children: .contain)
  }
}

struct MeetingBlock: View {
  @ObservedObject var model: NotchModel
  var body: some View {
    HStack(spacing: 10) {
      Circle().fill(red).frame(width: 6, height: 6)
      Text(model.meeting.transcribing && !model.meeting.recording ? "Transcribing" : "Recording").font(.system(size: 12, weight: .semibold)).foregroundStyle(.white)
      Clock(startedAt: model.meeting.startedAt, model: model, size: 12)
      Spacer(minLength: 4)
      PillButton(title: "Stop", label: "Stop the meeting recording") { model.emit("stop") }
    }
    .frame(width: bodyWidth)
  }
}

struct ChatBlock: View {
  @ObservedObject var model: NotchModel
  @FocusState private var focused: Bool
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      TextField("Message", text: $model.draft)
        .textFieldStyle(.plain).foregroundStyle(.white)
        .focused($focused)
        .onSubmit { model.submit() }
        .padding(.horizontal, 8).padding(.vertical, 5)
        .background(RoundedRectangle(cornerRadius: 7).fill(Color.white.opacity(0.1)))
        .accessibilityLabel("Message a Bot")
      if !model.reply.isEmpty {
        Text(model.reply).font(.system(size: 11)).lineLimit(1).foregroundStyle(.white)
        PillButton(title: "Open in Boathouse", label: "Open in Boathouse") { model.emit("open") }
      }
      if model.lines.count > 1 {
        PillButton(title: model.thread ? "Hide" : "Thread", label: model.thread ? "Hide the thread" : "Show the thread") { model.thread.toggle() }
      }
      if model.thread {
        ForEach(Array(model.lines.enumerated()), id: \.offset) { _, line in Text(line).font(.system(size: 11)).lineLimit(1).foregroundStyle(.white) }
      }
    }
    .frame(width: bodyWidth, alignment: .leading)
    .onChange(of: focused) { model.setTextFocus($0) }
    .onChange(of: model.chat) { if $0 { focused = true } }
    .onAppear { if model.chat { focused = true } }
  }
}

struct MoreRow: View {
  var count: Int
  @ObservedObject var model: NotchModel
  var body: some View {
    Button { model.emit("openInbox") } label: {
      Text("+\(count) more").font(.system(size: 11, weight: .medium)).foregroundStyle(dim).frame(width: bodyWidth, height: 22, alignment: .leading)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("\(count) more. Open the Inbox")
  }
}

struct ExpandedBody: View {
  @ObservedObject var model: NotchModel
  var body: some View {
    let sec = CrewLayout.sections(model.crew)
    let voiceOn = model.voice.shows
    let meetingOn = model.meeting.active
    let rows = sec.needs.rows.count + sec.working.rows.count + sec.finished.rows.count
    let showChat = model.chat || (sec.isEmpty && !voiceOn && !meetingOn)
    VStack(alignment: .leading, spacing: 4) {
      if !model.status.isEmpty { Text(model.status).font(.system(size: 12)).foregroundStyle(.white).frame(width: bodyWidth, alignment: .leading) }
      ForEach(Array(sec.needs.rows.enumerated()), id: \.element.id) { CrewRow(member: $1, model: model).enter($0, model) }
      if sec.needs.more > 0 { MoreRow(count: sec.needs.more, model: model) }
      ForEach(Array(sec.working.rows.enumerated()), id: \.element.id) { CrewRow(member: $1, model: model).enter($0 + sec.needs.rows.count, model) }
      if sec.working.more > 0 { MoreRow(count: sec.working.more, model: model) }
      ForEach(Array(sec.finished.rows.enumerated()), id: \.element.id) { CrewRow(member: $1, model: model).enter($0 + sec.needs.rows.count + sec.working.rows.count, model) }
      if sec.finished.more > 0 { MoreRow(count: sec.finished.more, model: model) }
      if voiceOn { VoiceBlock(model: model).enter(rows, model) }
      if meetingOn { MeetingBlock(model: model).enter(rows, model) }
      if showChat { ChatBlock(model: model) }
    }
    .padding(.vertical, 2)
    .fixedSize()
    .onGeometryChange(for: CGSize.self, of: \.size) { model.setBodySize($0) }
  }
}
