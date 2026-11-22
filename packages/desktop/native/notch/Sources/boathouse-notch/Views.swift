// SwiftUI for the notch: the two ears (collapsed) and the expanded body. The same views draw the live window and the --render PNGs.
import NotchCore
import SwiftUI

private let dim = Color.white.opacity(0.62)
private let orange = Color(red: 1, green: 0.62, blue: 0.04)
private let red = Color(red: 1, green: 0.27, blue: 0.23)
private let rowHeight: CGFloat = 40
let bodyWidth: CGFloat = 280

// MARK: collapsed

/// Left ear: up to three mini rowers, overlapping like a crew in a boat.
struct CrewEar: View {
  @ObservedObject var model: NotchModel

  var body: some View {
    let s = EarLayout.shown(model.crew)
    let w = EarLayout.leftWidth(model.crew)
    Group {
      if s.rowers.isEmpty {
        Color.clear.frame(width: 0, height: EarLayout.rowerHeight)
      } else {
        // The timeline only ticks while something moves; a still crew is drawn once.
        TimelineView(.animation(minimumInterval: 1.0 / 8, paused: !model.earAnimates)) { ctx in
          let t = model.renderTime?.timeIntervalSinceReferenceDate ?? ctx.date.timeIntervalSinceReferenceDate
          Canvas(rendersAsynchronously: true) { c, size in
            let animate = !model.reduceMotion
            for (i, m) in s.rowers.enumerated().reversed() {
              let rect = CGRect(x: CGFloat(i) * EarLayout.step, y: 0, width: EarLayout.rowerWidth, height: EarLayout.rowerHeight)
              var layer = c
              let pose = RowerPose.of(m, index: i, t: t, animate: animate, side: -1, cheer: model.cheerProgress(m.id, at: ctx.date))
              drawRower(&layer, in: rect, member: m, pose: pose)
              if let kind = badgeKind(m.state) {
                let pulse = animate && m.state == .needs ? 0.5 + 0.5 * sin(t * 2 * .pi / 1.6) : 1
                drawBadge(&c, kind: kind, center: CGPoint(x: rect.midX + 8, y: rect.minY + 2.5), r: 3.4, pulse: pulse)
              }
            }
            if s.more > 0 {
              c.draw(Text("+\(s.more)").font(.system(size: 11, weight: .semibold, design: .rounded)).foregroundColor(.white), at: CGPoint(x: size.width - EarLayout.moreWidth / 2 + 2, y: size.height / 2))
            }
          }
          .frame(width: w, height: EarLayout.rowerHeight)
        }
      }
    }
    .contentShape(Rectangle())
    .onTapGesture { model.pillTapped() }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(model.summary)
    .accessibilityAddTraits(.isButton)
  }
}

/// Right ear: one compact indicator, by priority.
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
        TimelineView(.animation(minimumInterval: 1.0 / 10, paused: model.reduceMotion || model.renderTime != nil)) { ctx in
          let p = model.reduceMotion ? 1 : 0.5 + 0.5 * sin((model.renderTime ?? ctx.date).timeIntervalSinceReferenceDate * 2 * .pi / 1.6)
          HStack(spacing: 4) {
            Circle().fill(orange).frame(width: 7, height: 7).scaleEffect(1 + 0.18 * p).opacity(0.78 + 0.22 * p)
            Text(n > 99 ? "99+" : "\(n)").font(.system(size: 11, weight: .semibold, design: .monospaced)).foregroundStyle(orange)
          }
        }
      case .voice(let level, let live):
        HStack(spacing: 5) {
          Bars(level: level, reduceMotion: model.reduceMotion, fixed: model.renderTime != nil).frame(width: 22, height: 14)
          if live { Circle().fill(red).frame(width: 6, height: 6) }
        }
      case .meeting(let at):
        HStack(spacing: 5) {
          Circle().fill(red).frame(width: 6, height: 6)
          Clock(startedAt: at, model: model, size: 11)
        }
      case .work(let workers, let at):
        HStack(spacing: 4) {
          Clock(startedAt: at, model: model, size: 11)
          if workers > 0 { Text("+\(workers)").font(.system(size: 10, weight: .medium, design: .monospaced)).foregroundStyle(dim) }
        }
      }
    }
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
        Capsule().fill(.white).frame(width: 2.5, height: 14 * h).frame(height: 14, alignment: .center)
      }
    }
    .animation(.easeOut(duration: 0.15), value: level)
  }
}

// MARK: expanded

/// A small rower in a row, 40 x 19.
struct Avatar: View {
  var member: CrewMember
  @ObservedObject var model: NotchModel
  var body: some View {
    let animates = member.state == .running && !model.reduceMotion && model.renderTime == nil
    TimelineView(.animation(minimumInterval: 1.0 / 20, paused: !animates)) { ctx in
      let t = model.renderTime?.timeIntervalSinceReferenceDate ?? ctx.date.timeIntervalSinceReferenceDate
      Canvas { c, _ in
        var layer = c
        let pose = RowerPose.of(member, index: 0, t: t, animate: !model.reduceMotion, side: -1, cheer: 0)
        drawRower(&layer, in: CGRect(x: 0, y: 0, width: 40, height: 19.3), member: member, pose: pose)
        if let kind = badgeKind(member.state) {
          drawBadge(&c, kind: kind, center: CGPoint(x: 27, y: 3.5), r: 3.6, pulse: 1)
        }
      }
    }
    .frame(width: 40, height: 20)
    .accessibilityHidden(true)
  }
}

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
    HStack(spacing: 8) {
      Avatar(member: member, model: model)
      VStack(alignment: .leading, spacing: 1) {
        HStack(spacing: 5) {
          Text(title).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
          if member.state == .running && member.workers > 0 {
            Text("+\(member.workers) \(member.workers == 1 ? "worker" : "workers")").font(.system(size: 9, weight: .medium)).foregroundStyle(dim)
              .padding(.horizontal, 5).padding(.vertical, 1).background(Capsule().fill(Color.white.opacity(0.12))).fixedSize()
          }
        }
        Text(detail).font(.system(size: 11)).foregroundStyle(dim).lineLimit(1).truncationMode(.tail)
      }
      Spacer(minLength: 4)
      trailing
    }
    .frame(width: bodyWidth, height: rowHeight)
    .contentShape(Rectangle())
    .onHover { hovering = $0 }
    .onTapGesture { tap() }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("\(title). \(detail)")
    .accessibilityAddTraits(.isButton)
    .accessibilityAction { tap() }
  }

  private var title: String { member.state == .needs ? "\(member.name) needs you" : member.name }

  private var detail: String {
    switch member.state {
    case .done: return "Finished · \(Words.ago(endedAtMs: member.endedAt, now: model.now))"
    case .error: return "\(member.phrase) · \(Words.ago(endedAtMs: member.endedAt, now: model.now))"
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
        if member.approvals > 1 { Text("\(member.approvals)").font(.system(size: 11, weight: .semibold, design: .monospaced)).foregroundStyle(orange) }
        PillButton(title: "Open", label: "Open the approval for \(member.name)", tint: orange) { tap() }
      }
    case .running:
      HStack(spacing: 6) {
        if hovering || model.confirmStop == member.id || model.renderHover == member.id {
          let armed = model.confirmStop == member.id
          PillButton(title: armed ? "Stop?" : "Stop", label: armed ? "Confirm stop \(member.name)" : "Stop \(member.name)", tint: armed ? red : .white) { model.tapStop(member.id) }
        }
        Clock(startedAt: member.startedAt, model: model, size: 11).foregroundStyle(dim)
      }
    case .done, .error: EmptyView()
    }
  }
}

struct VoiceBlock: View {
  @ObservedObject var model: NotchModel
  var body: some View {
    let v = model.voice
    VStack(alignment: .leading, spacing: 6) {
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
    let showChat = model.chat || (sec.isEmpty && !voiceOn && !meetingOn)
    VStack(alignment: .leading, spacing: 4) {
      if !model.status.isEmpty { Text(model.status).font(.system(size: 12)).foregroundStyle(.white).frame(width: bodyWidth, alignment: .leading) }
      ForEach(sec.needs.rows) { CrewRow(member: $0, model: model) }
      if sec.needs.more > 0 { MoreRow(count: sec.needs.more, model: model) }
      ForEach(sec.working.rows) { CrewRow(member: $0, model: model) }
      if sec.working.more > 0 { MoreRow(count: sec.working.more, model: model) }
      ForEach(sec.finished.rows) { CrewRow(member: $0, model: model) }
      if sec.finished.more > 0 { MoreRow(count: sec.finished.more, model: model) }
      if voiceOn { VoiceBlock(model: model) }
      if meetingOn { MeetingBlock(model: model) }
      if showChat { ChatBlock(model: model) }
    }
    .padding(.vertical, 2)
    .fixedSize()
    .onGeometryChange(for: CGSize.self, of: \.size) { model.setBodySize($0) }
  }
}
