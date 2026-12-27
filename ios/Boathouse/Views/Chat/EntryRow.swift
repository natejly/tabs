import BoathouseKit
import SwiftUI
import UIKit

struct ReplyDraft: Equatable { var entryId: String; var quote: String }

/// Rows take only value inputs (`quote`, `tag`, `stop` are precomputed by ChatView) and compare by entryId + updatedSeq,
/// so a streamed token elsewhere in the transcript does not re-run every row's body.
struct EntryRow: View, Equatable {
    @Environment(AppState.self) private var state
    let entry: Entry
    let agentId: String
    var quote: String?
    var tag: String?
    var stop = false
    /// The texting UI: set when message bubbles are on and this row is a bubble (see `Bubbles.runs`).
    var run: Bubbles.Mark?
    /// A reply that arrived while the chat was open (`Arrivals`): it rises in once, like desktop's `.enter`.
    var rise = false
    @Binding var reply: ReplyDraft?
    @Binding var viewing: ViewerItem?
    var scrollTo: (String) -> Void = { _ in }

    static func == (a: EntryRow, b: EntryRow) -> Bool {
        a.entry.entryId == b.entry.entryId && a.entry.updatedSeq == b.entry.updatedSeq && a.agentId == b.agentId
            && a.quote == b.quote && a.tag == b.tag && a.stop == b.stop && a.run == b.run && a.rise == b.rise
    }

    var body: some View {
        switch entry.body {
        case .userMessage(let m):
            UserBubble(entry: entry, m: m, quote: quote, run: run, reply: $reply, viewing: $viewing, scrollTo: scrollTo)
        case .assistantText(let m):
            // Simple chat shows the bubble once it is finished (desktop visibility.ts); no placeholder row while it streams.
            if m.streaming != true, !NoReply.strip(m.text).isEmpty {
                AssistantBubble(entry: entry, m: { var c = m; c.text = NoReply.strip(m.text); return c }(), run: run, reply: $reply, scrollTo: scrollTo)
                    .entrance(rise, y: Motion.msgRise, animation: Motion.snappy(Motion.spring), once: "msg:\(entry.entryId)")
            }
        case .approval(let a): ApprovalCardView(approval: a, agentId: agentId).id(a.approvalId) // fresh @State per approval: a reused card must not keep busy from the last one
        case .routineReport(let r):
            Card { VStack(alignment: .leading, spacing: 8) {
                Text(r.name).font(.caption.weight(.semibold)).foregroundStyle(Theme.text3) // plain tag; the Routine/Held meta row is Dev-only
                MarkdownText(text: r.text)
            } }
        case .digest(let d):
            Card { VStack(alignment: .leading, spacing: 8) {
                Text("Digest").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
                ForEach(d.items, id: \.entryId) { i in VStack(alignment: .leading, spacing: 2) {
                    Text(i.preview).font(.subheadline); if let w = i.why { Text(w).font(.caption).foregroundStyle(Theme.text3) }
                } }
            } }
        case .notice(let n):
            if n.fresh == true {
                HStack(spacing: 8) { Rectangle().fill(Theme.text3.opacity(0.35)).frame(height: 1); Text(n.text).font(.caption).foregroundStyle(Theme.text3).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true); Rectangle().fill(Theme.text3.opacity(0.35)).frame(height: 1) }
                    .accessibilityIdentifier("fresh-divider")
            } else { Text(n.text).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity) }
        case .eventLine(let e): EventLineRow(line: e)
        case .crewEvent(let e): CrewEventRow(event: e, bot: state.agent(e.botId))
        case .error(let e):
            Text(Visibility.errorText(e.message)).font(.subheadline).foregroundStyle(Theme.bad)
                .padding(8).frame(maxWidth: .infinity, alignment: .leading).background(Theme.bad.opacity(Theme.statusTint), in: RoundedRectangle(cornerRadius: Theme.radiusLg))
        case .document(let d):
            DocCardView(id: d.documentId, type: "doc", title: d.title, version: nil) { viewing = ViewerItem(kind: .document(d.documentId), title: d.title, agentId: agentId) }
        case .artifact(let a):
            if a.type == "ui" {
                WidgetTextRow(id: a.id, title: a.title, version: a.version)
            } else if a.type == "canvas", a.version != nil {
                CanvasEmbedRow(id: a.id, title: a.title, version: a.version) { viewing = ViewerItem(kind: .canvas(a.id), title: a.title, agentId: agentId) }
            } else if a.type == "canvas" {
                OpenRow(icon: "macwindow", title: a.title, subtitle: "Canvas" + (a.version.map { " · v\($0)" } ?? "")) { viewing = ViewerItem(kind: .canvas(a.id), title: a.title, agentId: agentId) }
            } else {
                DocCardView(id: a.id, type: a.type == "doc" ? "doc" : "file", title: a.title, version: a.version) {
                    viewing = ViewerItem(kind: a.type == "doc" ? .document(a.id) : .file(a.id), title: a.title, agentId: agentId)
                }
            }
        case .outbox(let o):
            Card { VStack(alignment: .leading, spacing: 4) {
                Text(o.status.capitalized).font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
                Text(o.summary).font(.subheadline)
            } }
        case .widget(let w):
            if w.type == "computer.handoff" { HandoffCard(widget: w, entryId: entry.entryId, agentId: agentId) }
            else if w.type == "google.event", !(w.state == nil || w.state == "active") || w.data?["myResponse"] == nil, let ev = ChatCards.event(w.data) {
                EventResultCard(title: ev.title, when: ev.when, tag: tag)
            } else if let plan = PlanWidget.parse(type: w.type, data: w.data) {
                PlanWidgetView(entryId: entry.entryId, plan: plan, active: w.state == nil || w.state == "active", note: w.note)
            } else if let qs = QuestionsWidget.parse(type: w.type, data: w.data) {
                QuestionsWidgetView(entryId: entry.entryId, agentId: agentId, q: qs, active: w.state == nil || w.state == "active")
            } else if let card = ChoiceCard.parse(type: w.type, data: w.data) {
                ChoiceCardView(entryId: entry.entryId, card: card, active: w.state == nil || w.state == "active", note: w.note)
            } else if let m = WidgetCards.resolve(type: w.type, data: w.data, state: w.state, fallback: w.fallback, card: w.card) {
                WidgetModelCard(entryId: entry.entryId, agentId: agentId, model: m, note: w.note)
            }
        case .suggestion(let s): SuggestionCard(s: s)
        case .toolCall(let t): BotCard(t: t)
        case .unknown: Text("Open on your Mac to see this.").font(.footnote).foregroundStyle(Theme.text3).padding(8).card()
        case .plan(let p): PlanCardView(todos: p.todos)
        case .taskEvent(let t): if t.event == "failed" { FailedTaskCard(event: t, agentId: agentId) }
        case .thinking, .routineEvent: EmptyView()
        }
    }
}

private struct CrewEventRow: View {
    let event: CrewEventBody
    let bot: Agent?

    var body: some View {
        let name = bot?.name ?? "Bot"
        let text = event.type == "handoff" ? "Floor → \(name)\(event.text.isEmpty ? "" : ": \(event.text)")" : "\(name) \(event.type)"
        Text(text).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct HandoffCard: View {
    @Environment(AppState.self) private var state
    let widget: WidgetBody
    let entryId: String
    let agentId: String

    var body: some View {
        let reason = widget.data?["reason"]?.stringValue ?? "help"
        let message = widget.data?["message"]?.stringValue ?? widget.fallback
        Card {
            VStack(alignment: .leading, spacing: 8) {
                Text(HandoffCopy.title(reason)).font(.subheadline.weight(.semibold))
                Text(message).font(.subheadline)
                if widget.state == nil || widget.state == "active" {
                    HandoffShot(agentId: agentId) { state.takeScreen = true; state.screen = ScreenRoute(id: agentId) }
                }
                if widget.state != "done" {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { buttons }
                        VStack(alignment: .leading, spacing: 8) { buttons }
                    }
                }
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        Button("Take control") { state.takeScreen = true; state.screen = ScreenRoute(id: agentId) }.buttonStyle(AccentButtonStyle())
        Button("Open screen") { state.screen = ScreenRoute(id: agentId) }.buttonStyle(AccentButtonStyle(filled: false))
        Button { Task { try? await state.api?.widgetAction(entryId, action: "cancel"); await state.loadTranscript(agentId) } } label: { Text("Cancel").tapTarget() }
            .font(.subheadline).foregroundStyle(Theme.text2)
    }
}

/// The bot's screen while the handoff is pending: a snapshot every 3 s, the last image kept on any error (a 429 included). The task ends with the view.
struct HandoffShot: View {
    @Environment(AppState.self) private var state
    let agentId: String
    let open: () -> Void
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Button(action: open) { Image(uiImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg)) }
                    .buttonStyle(.plain).accessibilityLabel("Take control of the screen")
            }
        }
        .task(id: agentId) {
            while !Task.isCancelled {
                if let d = try? await state.api?.displayShot(agentId), let ui = UIImage(data: d) { image = ui }
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View { content.frame(maxWidth: .infinity, alignment: .leading).padding(Metrics.inner).card() }
}

/// Compact document card (Claude-style): first-page thumbnail over title and type. Left-aligned at ~170pt rather than a full-width row; rows are separate list items, so no side-by-side wrap.
struct DocCardView: View {
    @Environment(AppState.self) private var state
    let id: String, type: String, title: String, version: Int?
    let action: () -> Void
    @State private var deleted = false
    private var kind: AttachmentKind { AttachmentKind(kind: nil, name: title) }
    private var label: String {
        if type == "doc" { return "Doc" }
        let ext = (title as NSString).pathExtension.lowercased()
        return ext == "pptx" ? "Slides" : ext.isEmpty ? "File" : ext.uppercased()
    }
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 4) {
                if !deleted { FileThumb(fileId: id, kind: kind, thumbType: type, version: version, symbol: type == "doc" ? "doc.text" : nil, size: 170, height: 120).clipShape(UnevenRoundedRectangle(topLeadingRadius: Metrics.cardRadius, topTrailingRadius: Metrics.cardRadius)) }
                Text(title).font(.subheadline.weight(.semibold)).strikethrough(deleted).lineLimit(2).multilineTextAlignment(.leading).padding(.horizontal, 10)
                Text(deleted ? "Deleted" : label + (version.map { " · v\($0)" } ?? "")).font(.caption).foregroundStyle(Theme.text2).padding(.horizontal, 10).padding(.bottom, 8)
            }
            .foregroundStyle(deleted ? Theme.text3 : Theme.text)
            .frame(width: 170, alignment: .leading).card()
        }
        .buttonStyle(.plain).disabled(deleted)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityLabel(deleted ? "\(title), deleted" : "Open \(title)")
        .task(id: id) {
            guard type == "file", let api = state.api else { return }
            do { _ = try await api.file(id); deleted = false }
            catch APIError.notFound { deleted = true }
            catch {}
        }
    }
}

struct OpenRow: View {
    @Environment(AppState.self) private var state
    let icon: String, title: String, subtitle: String
    /// When set, a 404 on GET /api/files/:id marks the card deleted.
    var fileId: String?
    let action: () -> Void
    @State private var deleted = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: Metrics.inner) {
                Image(systemName: icon).font(.title3).foregroundStyle(deleted ? Theme.text3 : Theme.accent)
                    .frame(width: Metrics.tap, height: Metrics.tap).background(Theme.surface2, in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.subheadline.weight(.semibold)).strikethrough(deleted)
                    Text(deleted ? "Deleted" : subtitle).font(.caption).foregroundStyle(Theme.text3)
                }
                Spacer(); Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.text3).accessibilityHidden(true)
            }
            .foregroundStyle(deleted ? Theme.text3 : Theme.text).padding(Metrics.inner).card()
        }
        .buttonStyle(.plain)
        .task(id: fileId) {
            guard let fileId, let api = state.api else { return }
            do { _ = try await api.file(fileId); deleted = false }
            catch APIError.notFound { deleted = true }
            catch {}
        }
    }
}

struct UserBubble: View {
    @Environment(AppState.self) private var state
    let entry: Entry
    let m: UserMessageBody
    var quote: String?
    var run: Bubbles.Mark?
    @Binding var reply: ReplyDraft?
    @Binding var viewing: ViewerItem?
    var scrollTo: (String) -> Void
    var body: some View {
        let fromBot = m.from
        VStack(alignment: fromBot == nil ? .trailing : .leading, spacing: 8) {
            if let f = fromBot { Text(f.delegated != nil ? "Delegated by \(f.name)" : "From \(f.name)").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3) }
            QuoteButton(quote: quote, replyTo: m.replyTo, scrollTo: scrollTo)
            ForEach(Array((m.images ?? []).enumerated()), id: \.offset) { _, img in
                InlineImage(base64: img.dataBase64)
            }
            ForEach(m.attachments ?? []) { a in
                Button { viewing = ViewerItem(kind: .attachment(a.id), title: a.name) } label: {
                    AttachmentPreview(name: a.name, kind: a.kind, size: a.size, pages: a.pages, cacheKey: a.id, remote: a)
                }.buttonStyle(.plain)
            }
            if !m.text.isEmpty {
                // Owner bubbles are filled with the accent (iMessage style); a message from another Bot sits left in the Bot grey.
                BubbleText(text: m.text, mine: fromBot == nil, run: run)
                    .bubbleWidth(fromBot == nil ? .trailing : .leading)
            }
            ReactionPills(entry: entry, reactions: m.reactions)
        }
        .frame(maxWidth: .infinity, alignment: fromBot == nil ? .trailing : .leading)
        .contextMenu { ReactionMenu(entry: entry, quote: m.text, reply: $reply) }
    }
}

/// One text bubble, shared by sent, unsent (outbox) and other Bots' messages so they match.
struct BubbleText: View {
    let text: String
    let mine: Bool
    var run: Bubbles.Mark?
    var body: some View {
        Text(text).font(.body).lineSpacing(3).padding(.horizontal, 14).padding(.vertical, 10)
            .foregroundStyle(mine ? Theme.accentFg : Theme.text) // accentFg is the theme's contrast-checked text on the accent
            .background(mine ? Theme.accent : Theme.agentBubble, in: Self.shape(run: run, mine: mine))
    }

    /// Round all over, with small corners on the sender's side only where a run of bubbles joins.
    static func shape(run: Bubbles.Mark?, mine: Bool) -> UnevenRoundedRectangle {
        let r = Metrics.bubbleRadius, joint: CGFloat = 6
        let top = run?.joinsPrevious == true ? joint : r
        let bottom = run?.tail == false ? joint : r
        return UnevenRoundedRectangle(topLeadingRadius: mine ? r : top, bottomLeadingRadius: mine ? r : bottom, bottomTrailingRadius: mine ? bottom : r, topTrailingRadius: mine ? top : r, style: .continuous)
    }
}

extension View {
    /// A column `Metrics.bubbleWidth` of the chat wide; shorter content hugs its side of it.
    func bubbleWidth(_ side: Alignment) -> some View {
        containerRelativeFrame(.horizontal, alignment: side) { width, _ in width * Metrics.bubbleWidth }
    }
}

/// Sent-image thumbnail: base64 is decoded and downsampled to 220 pt off the main thread, once per image.
struct InlineImage: View {
    let base64: String
    @State private var image: UIImage?
    @State private var failed = false
    private static let cache = NSCache<NSNumber, UIImage>()
    var body: some View {
        // Always one child: a modifier on a Group goes to each child, so `if let image` alone left none and the .task never ran.
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: 220, maxHeight: 220).clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
            } else if failed {
                Label("Photo", systemImage: "photo").font(.footnote).foregroundStyle(Theme.text2).padding(8).card(Theme.surface2, radius: Theme.radiusLg)
            } else {
                RoundedRectangle(cornerRadius: Theme.radiusLg).fill(Theme.surface2).frame(width: 160, height: 160)
            }
        }
        .accessibilityLabel("Attached photo")
        .task(id: base64.hashValue) {
            let key = NSNumber(value: base64.hashValue)
            if let hit = Self.cache.object(forKey: key) { image = hit; return }
            let b64 = base64, px = 220 * UIScreen.main.scale
            let ui = await Task.detached(priority: .userInitiated) { InlineImageDecode.thumbnail(b64, maxPixel: px).map { UIImage(cgImage: $0) } }.value
            if let ui { Self.cache.setObject(ui, forKey: key); image = ui } else { failed = true }
        }
    }
}

struct AssistantBubble: View {
    let entry: Entry
    let m: AssistantTextBody
    var run: Bubbles.Mark?
    @Binding var reply: ReplyDraft?
    var scrollTo: (String) -> Void
    var body: some View {
        if let run { bubble(run) } else { prose }
    }

    /// Texting UI (desktop `.bubbles .bub-agent .assistant`): grey surface, the sent bubble's shape mirrored.
    /// No avatar: the Bot's crewmate shows only while it works (`WorkingPresence`); crew chats name the speaker in `SpeakerRow`.
    private func bubble(_ run: Bubbles.Mark) -> some View {
        let shape = BubbleText.shape(run: run, mine: false)
        return HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                if let t = m.tag { Text(t).font(.caption).foregroundStyle(Theme.text3) }
                Group { if m.plain == true { Text(verbatim: m.text) } else { MarkdownText(text: m.text) } }
                    .font(.body).lineSpacing(3)
                ReactionPills(entry: entry, reactions: m.reactions)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(Theme.agentBubble, in: shape)
            Spacer(minLength: 40)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contextMenu { ReactionMenu(entry: entry, quote: m.text, reply: $reply) }
    }

    private var prose: some View {
        // Prose, not a bubble: the reply running edge to edge, no avatar (desktop shows the Bot only while it works).
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                if let t = m.tag { Text(t).font(.caption).foregroundStyle(Theme.text3) }
                Group { if m.plain == true { Text(verbatim: m.text) } else { MarkdownText(text: m.text) } }
                    .font(.body).lineSpacing(4)
                ReactionPills(entry: entry, reactions: m.reactions)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.leading, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contextMenu { ReactionMenu(entry: entry, quote: m.text, reply: $reply) }
    }

}

struct QuoteButton: View {
    var quote: String?
    var replyTo: String?
    var scrollTo: (String) -> Void
    var body: some View {
        if let replyTo, let q = quote {
            Button { scrollTo(replyTo) } label: {
                Text(q).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 0.5))
                    .tapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Replying to \(q)")
        }
    }
}

struct ReactionPills: View {
    @Environment(AppState.self) private var state
    let entry: Entry
    let reactions: [Reaction]?
    var body: some View {
        if let reactions, !reactions.isEmpty {
            HStack(spacing: 4) {
                ForEach(Array(reactions.enumerated()), id: \.offset) { _, r in
                    if r.by == "owner" {
                        Button { Task { try? await state.api?.react(entry.entryId, emoji: r.emoji, on: false) } } label: { Text(r.emoji).tapTarget() }
                            .accessibilityLabel("Remove your reaction")
                    } else {
                        Text(r.emoji).frame(minHeight: Metrics.tap).accessibilityLabel("Bot reaction")
                    }
                }
            }
            .font(.body).buttonStyle(.plain)
            .padding(.horizontal, 8)
            .background(Theme.surface2, in: Capsule()).overlay(Capsule().strokeBorder(Theme.border, lineWidth: 1))
        }
    }
}

struct ReactionMenu: View {
    @Environment(AppState.self) private var state
    let entry: Entry
    let quote: String
    @Binding var reply: ReplyDraft?
    var body: some View {
        ControlGroup {
            ForEach(reactionEmoji, id: \.self) { emoji in
                Button(emoji) { Task { try? await state.api?.react(entry.entryId, emoji: emoji, on: true) } }
            }
        }
        .controlGroupStyle(.compactMenu)
        Button { reply = ReplyDraft(entryId: entry.entryId, quote: ChatParity.quote(of: [entry], id: entry.entryId) ?? String(quote.prefix(120))) } label: { Label("Reply", systemImage: "arrowshape.turn.up.left") }
        if !quote.isEmpty {
            Button { UIPasteboard.general.string = quote } label: { Label("Copy", systemImage: "doc.on.doc") }
        }
    }
}

struct EventResultCard: View {
    let title: String
    let when: String
    let tag: String?
    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(title).font(.subheadline.weight(.semibold))
                    if let tag {
                        Spacer(minLength: 4)
                        Text(tag).font(.caption).foregroundStyle(Theme.ok)
                    }
                }
                if !when.isEmpty { Text(when).font(.footnote).foregroundStyle(Theme.text3) }
            }
        }
    }
}

extension Notification.Name { static let focusComposer = Notification.Name("boathouse.focusComposer") }

struct PlanWidgetView: View {
    @Environment(AppState.self) private var state
    let entryId: String
    let plan: PlanWidget
    let active: Bool
    let note: String?
    @State private var all = false
    @State private var busy = false

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 8) {
                Text(plan.title).font(.subheadline.weight(.semibold))
                if !plan.summary.isEmpty { Text(plan.summary).font(.footnote).foregroundStyle(Theme.text2) }
                let shown = all ? plan.steps : Array(plan.steps.prefix(PlanWidget.collapseAfter))
                ForEach(Array(shown.enumerated()), id: \.offset) { i, s in
                    HStack(alignment: .top, spacing: 8) { Text("\(i + 1).").foregroundStyle(Theme.text3); Text(s) }.font(.footnote)
                }
                if plan.steps.count > PlanWidget.collapseAfter {
                    Button { all.toggle() } label: { Text(all ? "Show fewer" : "Show \(plan.steps.count - PlanWidget.collapseAfter) more").tapTarget() }.font(.caption).foregroundStyle(Theme.text3)
                }
                section("Files", plan.files); section("Risks", plan.risks); section("Assumptions", plan.assumptions)
                if active {
                    HStack {
                        Spacer(minLength: 0)
                        Button("Revise") { NotificationCenter.default.post(name: .focusComposer, object: nil) }
                            .buttonStyle(AccentButtonStyle(filled: false)).accessibilityLabel("Revise")
                        Button("Build") { Task { busy = true; defer { busy = false }; await state.attempt { try await state.api?.widgetAction(entryId, action: "build", input: [:]) } } }
                            .buttonStyle(AccentButtonStyle()).disabled(busy || !state.canWrite).accessibilityLabel("Build")
                    }
                } else if let note, !note.isEmpty {
                    HStack(spacing: 8) { Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ok); Text(note).font(.subheadline) }
                }
            }
        }
    }

    @ViewBuilder private func section(_ label: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
                ForEach(Array(items.enumerated()), id: \.offset) { _, x in Text("• " + x).font(.footnote) }
            }
        }
    }
}

struct QuestionsWidgetView: View {
    @Environment(AppState.self) private var state
    let entryId: String
    let agentId: String
    let q: QuestionsWidget
    let active: Bool
    @State private var picks: [String: Set<String>] = [:]
    @State private var other: [String: String] = [:]
    @State private var busy = false

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 8) {
                if !q.title.isEmpty { Text(q.title).font(.subheadline.weight(.semibold)) }
                if let d = q.decided { Text("\(state.name(of: agentId)) answered: \(d)").font(.caption).foregroundStyle(Theme.text3) }
                ForEach(q.questions) { item in
                    VStack(alignment: .leading, spacing: 8) {
                        if let h = item.header, !h.isEmpty { Pill(text: h) }
                        Text(item.question).font(.subheadline)
                        if active {
                            ForEach(item.options) { o in
                                let on = picks[item.id]?.contains(o.id) == true
                                Button { toggle(item, o.id) } label: {
                                    HStack { Image(systemName: on ? "checkmark.circle.fill" : "circle"); Text(o.label); Spacer() }
                                        .frame(minHeight: Metrics.tap).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).accessibilityLabel(o.label).accessibilityAddTraits(on ? .isSelected : [])
                            }
                            TextField("Other", text: Binding(get: { other[item.id] ?? "" }, set: { other[item.id] = $0 })).textFieldStyle(.roundedBorder).accessibilityLabel("Other")
                        }
                    }
                }
                if active {
                    let answers = q.answers(picks: picks, other: other)
                    HStack {
                        Button { Task { busy = true; defer { busy = false }; await state.attempt { try await state.api?.widgetAction(entryId, action: "dismiss", input: [:]) } } } label: { Text(q.decided == nil ? "Dismiss" : "Keep").tapTarget() }
                            .font(.footnote).foregroundStyle(Theme.text3).disabled(busy || !state.canWrite)
                        Spacer(minLength: 0)
                        Button(q.decided == nil ? "Submit" : "Override") { if let answers { Task { busy = true; defer { busy = false }; await state.attempt { try await state.api?.widgetAction(entryId, action: "answer", input: ["answers": answers]) } } } }
                            .buttonStyle(AccentButtonStyle()).disabled(busy || !state.canWrite || answers == nil).accessibilityLabel("Submit answers")
                    }
                }
            }
        }
    }

    private func toggle(_ item: QuestionsWidget.Question, _ id: String) {
        var s = picks[item.id] ?? []
        if item.multi { if s.contains(id) { s.remove(id) } else { s.insert(id) } } else { s = [id] }
        picks[item.id] = s
    }
}

struct ChoiceCardView: View {
    @Environment(AppState.self) private var state
    let entryId: String
    let card: ChoiceCard
    let active: Bool
    let note: String?
    @State private var picked: Set<String> = []
    @State private var other = ""
    @State private var busy = false

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 8) {
                Text(card.title).font(.subheadline.weight(.semibold))
                if let body = card.body, !body.isEmpty { Text(body).font(.footnote).foregroundStyle(Theme.text2) }
                if active {
                    switch card.kind {
                    case .choice:
                        ForEach(Array(card.options.enumerated()), id: \.element.id) { i, o in
                            optionRow(letter: String(Character(UnicodeScalar(UInt8(65 + i % 26)))), label: o.label, on: picked.contains(o.id)) { toggle(o.id) }
                        }
                        if card.other { TextField("Other", text: $other).textFieldStyle(.roundedBorder).accessibilityLabel("Other") }
                        HStack {
                            Spacer(minLength: 0)
                            Button("Send") { Task { await send() } }.buttonStyle(AccentButtonStyle()).disabled(busy || !state.canWrite || !canSend)
                                .accessibilityLabel("Send answer")
                        }
                    case .confirm(let label):
                        HStack {
                            Spacer(minLength: 0)
                            Button("No") { act("decline") }.buttonStyle(AccentButtonStyle(filled: false)).accessibilityLabel("No")
                            Button(label) { act("confirm") }.buttonStyle(AccentButtonStyle()).accessibilityLabel(label)
                        }.disabled(busy || !state.canWrite)
                    }
                    Button { act("dismiss") } label: { Text("Dismiss").tapTarget() }.font(.footnote).foregroundStyle(Theme.text3).disabled(busy || !state.canWrite)
                        .accessibilityLabel("Dismiss")
                } else if let note, !note.isEmpty {
                    HStack(spacing: 8) {
                        Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ok)
                        Text(note).font(.subheadline)
                    }
                }
            }
        }
    }

    /// A choice as a full-width row behind a lettered square; a tick marks the picked ones.
    private func optionRow(letter: String, label: String, on: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack(spacing: Metrics.inner) {
                Text(letter).font(.footnote.weight(.semibold)).foregroundStyle(on ? Theme.accentFg : Theme.text2)
                    .frame(minWidth: 28, minHeight: 28).background(on ? Theme.accent : Theme.surface2, in: RoundedRectangle(cornerRadius: 8))
                Text(label).font(.subheadline).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if on { Image(systemName: "checkmark").font(.footnote.weight(.semibold)) }
            }
            .frame(minHeight: Metrics.tap).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var canSend: Bool { !picked.isEmpty || !other.trimmingCharacters(in: .whitespaces).isEmpty }

    private func toggle(_ id: String) {
        if card.multi { if picked.contains(id) { picked.remove(id) } else { picked.insert(id) } }
        else { picked = [id] }
    }

    private func send() async {
        var input: [String: String] = [:]
        if card.multi { input["options"] = picked.sorted().joined(separator: "\n") }
        else if let id = picked.first { input["option"] = id }
        let extra = other.trimmingCharacters(in: .whitespaces)
        if !extra.isEmpty { input["other"] = extra }
        await run("answer", input)
    }

    private func act(_ action: String) { Task { await run(action, [:]) } }

    private func run(_ action: String, _ input: [String: String]) async {
        busy = true
        defer { busy = false }
        await state.attempt { try await state.api?.widgetAction(entryId, action: action, input: input) }
    }
}

/// GFM blocks like the desktop's remark-gfm + remark-math: headings, lists, quotes, tables (scroll sideways),
/// fenced code and `$$` math. Inline bold, italic, links and inline code go through AttributedString(markdown:).
struct MarkdownText: View {
    let text: String
    private final class Parsed { let blocks: [MarkdownBlock]; init(_ b: [MarkdownBlock]) { blocks = b } }
    private static let cache: NSCache<NSString, Parsed> = { let c = NSCache<NSString, Parsed>(); c.countLimit = 300; return c }()
    private var blocks: [MarkdownBlock] {
        if let hit = Self.cache.object(forKey: text as NSString) { return hit.blocks }
        let b = MarkdownBlocks.split(text)
        Self.cache.setObject(Parsed(b), forKey: text as NSString)
        return b
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in block(b) }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder private func block(_ b: MarkdownBlock) -> some View {
        switch b {
        case .paragraph(let p): if MathText.hasMath(p) { MathView(p, block: false) } else { Inline(p) }
        case .heading(let level, let t):
            Inline(t).font(level == 1 ? .title3.weight(.bold) : level == 2 ? .headline : .subheadline.weight(.semibold))
                .padding(.top, level <= 2 ? 4 : 0)
        case .list(let items):
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, it in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(it.marker).foregroundStyle(Theme.text3).monospacedDigit()
                        Inline(it.text)
                    }
                    .padding(.leading, CGFloat(it.depth) * 16)
                }
            }
        case .quote(let q):
            MarkdownText(text: q).foregroundStyle(Theme.text2)
                .padding(.leading, 8)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.borderStrong).frame(width: 3) }
        case .rule: Rectangle().fill(Theme.border).frame(height: 1)
        case .code(_, let c): mono(c)
        case .math(let m): MathView(m, block: true)
        case .table(let header, let rows):
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                    GridRow { ForEach(Array(header.enumerated()), id: \.offset) { _, h in cell(h, head: true) } }
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                        GridRow { ForEach(Array(r.enumerated()), id: \.offset) { _, c in cell(c, head: false) } }
                    }
                }
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 0.5))
                .clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
            }
            .accessibilityIdentifier("md-table")
        }
    }

    private func cell(_ t: String, head: Bool) -> some View {
        Inline(t).font(head ? .subheadline.weight(.semibold) : .subheadline)
            .padding(.horizontal, 8).padding(.vertical, 8)
            .frame(minWidth: 60, alignment: .leading)
            .background(head ? Theme.surface : Color.clear)
            .overlay(Rectangle().stroke(Theme.border, lineWidth: 0.5))
    }

    private func mono(_ c: String) -> some View {
        ScrollView(.horizontal, showsIndicators: false) { Text(c).font(.system(.footnote, design: .monospaced)).padding(8) }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 0.5))
    }
}

/// One line of inline markdown.
struct Inline: View {
    let s: String
    init(_ s: String) { self.s = s }
    private final class Box { let a: AttributedString?; init(_ a: AttributedString?) { self.a = a } }
    private static let cache: NSCache<NSString, Box> = { let c = NSCache<NSString, Box>(); c.countLimit = 600; return c }()
    private var parsed: AttributedString? {
        if let hit = Self.cache.object(forKey: s as NSString) { return hit.a }
        var out = try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        if var a = out {
            for r in a.runs where r.inlinePresentationIntent?.contains(.code) == true { a[r.range].backgroundColor = Theme.surface }
            out = a
        }
        Self.cache.setObject(Box(out), forKey: s as NSString)
        return out
    }
    var body: some View {
        if let a = parsed { Text(a).tint(Theme.accent) } else { Text(s) }
    }
}

/// Generic widget card (see WidgetCards): phone-built models for desktop types without their own view, and the server's `card` for plugin types. Title, lines, rows, actions; `confirm` actions ask first.
struct WidgetModelCard: View {
    @Environment(AppState.self) private var state
    @Environment(\.openURL) private var openURL
    let entryId: String
    let agentId: String
    let model: WidgetCardModel
    let note: String?
    @State private var typing: WidgetCardModel.Action?
    @State private var words = ""
    @State private var confirming: WidgetCardModel.Action?
    @State private var busy = false

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    Text(model.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                    if let c = model.chip { Spacer(minLength: 4); Text(c).font(.caption).foregroundStyle(Theme.text3) }
                }
                ForEach(Array(model.lines.enumerated()), id: \.offset) { _, l in Text(l).font(.footnote).foregroundStyle(Theme.text2) }
                ForEach(model.rows) { r in
                    if let t = r.toggle {
                        Button { t.confirm ? (confirming = t) : run(t) } label: { rowLabel(r) }.buttonStyle(.plain).disabled(busy || !state.canWrite)
                            .accessibilityLabel(r.title).accessibilityAddTraits(r.done == true ? .isSelected : [])
                    } else { rowLabel(r) }
                }
                if let t = typing {
                    TextField(t.label, text: $words, axis: .vertical).textFieldStyle(.roundedBorder).lineLimit(2...5)
                    HStack {
                        Spacer(minLength: 0)
                        Button("Cancel") { typing = nil }.buttonStyle(AccentButtonStyle(filled: false))
                        Button("Send") { var a = t; a.input[t.textKey ?? "text"] = .string(words); if t.confirm { confirming = a; typing = nil; words = "" } else { run(a) { typing = nil; words = "" } } }
                            .buttonStyle(AccentButtonStyle()).disabled(busy || words.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                } else if !model.actions.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(model.actions) { a in
                                Button(a.label) {
                                    if let u = a.url { openURL(u) } else if a.textKey != nil { typing = a } else if a.confirm { confirming = a } else { run(a) }
                                }
                                .buttonStyle(AccentButtonStyle(filled: a.primary)).frame(minHeight: 44)
                                .disabled(busy || (a.url == nil && !state.canWrite))
                            }
                        }
                    }
                } else if let note, !note.isEmpty {
                    HStack(spacing: 8) { Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ok); Text(note).font(.subheadline) }
                }
            }
        }
        .confirmationDialog(confirming.map { "\($0.label)?" } ?? "", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), titleVisibility: .visible) {
            if let a = confirming { Button(a.label) { run(a) } }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func rowLabel(_ r: WidgetCardModel.Row) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if let d = r.done { Image(systemName: d ? "checkmark.circle.fill" : "circle").foregroundStyle(d ? Theme.ok : Theme.text3).accessibilityLabel(d ? "Done" : "Not done") }
            VStack(alignment: .leading, spacing: 1) {
                Text(r.title).font(.subheadline).strikethrough(r.done == true).foregroundStyle(Theme.text)
                if let d = r.detail { Text(d).font(.caption).foregroundStyle(Theme.text3).lineLimit(3) }
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: r.toggle == nil ? nil : 44)
        .contentShape(Rectangle())
    }

    private func run(_ a: WidgetCardModel.Action, then: @escaping () -> Void = {}) {
        busy = true
        Task {
            defer { busy = false }
            if a.faceID, !(await Lock.authenticate(reason: "\(a.label): \(model.title)")) { return }
            await state.attempt { try await state.api?.widgetAction(entryId, action: a.action, json: a.input) }
            then()
            await state.loadTranscript(agentId)
        }
    }
}

struct SuggestionCard: View {
    @Environment(AppState.self) private var state
    let s: SuggestionBody
    @State private var busy = false
    var body: some View {
        Card { VStack(alignment: .leading, spacing: 8) {
            Label(s.title, systemImage: "lightbulb").font(.subheadline.weight(.semibold))
            Text(s.reason).font(.footnote).foregroundStyle(Theme.text2)
            if s.status == "open" {
                HStack {
                    Spacer(minLength: 0)
                    Button("Dismiss") { run { _ = try await state.api?.dismissSuggestion(s.suggestionId) } }.buttonStyle(AccentButtonStyle(filled: false))
                    Button("Accept") { run { _ = try await state.api?.acceptSuggestion(s.suggestionId) } }.buttonStyle(AccentButtonStyle())
                }.disabled(busy || !state.banner.canWrite)
            } else { Text(s.status.capitalized + (s.note.map { " · \($0)" } ?? "")).font(.caption).foregroundStyle(Theme.text3) }
        } }
    }
    private func run(_ f: @escaping () async throws -> Void) {
        busy = true
        Task { defer { busy = false }; do { try await f() } catch { state.show(Visibility.errorText(error.localizedDescription)) } }
    }
}

struct EventLineRow: View {
    let line: EventLineBody
    @State private var expanded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var base: some View { Text(line.text).font(.caption).foregroundStyle(Theme.text3).multilineTextAlignment(.center) }
    var body: some View {
        if let items = line.items, !items.isEmpty {
            VStack(spacing: 4) {
                // Desktop .collapse: height and opacity over --dur-snap on --ease-out; the chevron turns on --spring-snappy.
                Button { Motion.run(Motion.easeOut(Motion.snap), reduce: reduceMotion) { expanded.toggle() } } label: {
                    HStack(spacing: 4) {
                        base
                        Image(systemName: "chevron.down").font(.caption2).foregroundStyle(Theme.text3).accessibilityHidden(true)
                            .rotationEffect(.degrees(expanded ? 180 : 0))
                            .animation(reduceMotion ? nil : Motion.snappy(Motion.snap), value: expanded)
                    }.frame(maxWidth: .infinity, minHeight: Metrics.tap).contentShape(Rectangle())
                }.buttonStyle(.plain)
                if expanded {
                    VStack(alignment: .leading, spacing: 2) {
                        // Desktop .tool-group-body rows: each rises 4pt, 30ms apart, capped at the sixth.
                        ForEach(Array(items.enumerated()), id: \.offset) { i, s in
                            Text(s).font(.caption).foregroundStyle(Theme.text2)
                                .entrance(true, y: Motion.rowRise, animation: Motion.easeOut(Motion.snap).delay(Double(min(i, Motion.rowStaggerCap)) * Motion.rowStagger))
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(Color(uiColor: .secondarySystemFill), in: RoundedRectangle(cornerRadius: Theme.radiusLg))
                        .transition(.opacity)
                }
            }
        } else {
            base.frame(maxWidth: .infinity)
        }
    }
}

/// Bot-to-Bot tool cards (message_bot / ask_bot) without `via`.
struct BotCard: View {
    let t: ToolCallBody
    var body: some View {
        let kind = Visibility.botToolKind(name: t.name, input: t.input)
        let to = t.input?["to"]?.stringValue ?? t.input?["bot"]?.stringValue ?? t.input?["agent"]?.stringValue ?? "a Bot"
        let text = t.input?["text"]?.stringValue ?? t.input?["message"]?.stringValue ?? t.input?["question"]?.stringValue
        Card { VStack(alignment: .leading, spacing: 4) {
            Label(kind == "ask" ? "Asked \(to)" : "Messaged \(to)", systemImage: "bubble.left.and.bubble.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
            if let text { Text(text).font(.subheadline) }
            if let out = t.output, !out.isEmpty { Text(out).font(.footnote).foregroundStyle(Theme.text2) }
        } }
    }
}

/// A chat widget as text: its title and the values the server wrote out. No buttons: it is answered on the computer.
private struct WidgetTextRow: View {
    @Environment(AppState.self) private var state
    let id: String, title: String, version: Int?
    @State private var text: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.subheadline.weight(.semibold))
            if let text, !text.isEmpty { Text(text).font(.subheadline).textSelection(.enabled) }
            Text("Open on your computer to use it.").font(.caption).foregroundStyle(Theme.text3)
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(Metrics.inner).card()
        .task(id: version) { if let w = try? await state.api?.widget(id) { text = w.fallback } }
    }
}

/// Canvas shown inline in chat: a picture of the real page under a slim header, tap to open it full. Without a picture, a stored HTML page is shown in the
/// offline web view (bottom grip to resize; height remembered per canvas, double-tap resets) and a code page is just its title.
struct CanvasEmbedRow: View {
    @Environment(AppState.self) private var state
    let id: String, title: String, version: Int?
    let open: () -> Void
    @Environment(\.colorScheme) private var scheme
    @State private var picture: UIImage?
    @State private var width: CGFloat = 0
    @State private var html: String?
    @State private var noPage = false
    @State private var failed = false
    @State private var height: CGFloat?
    @State private var dragStart: CGFloat?

    private static let minH: CGFloat = 200, maxH: CGFloat = 1200
    private static func key(_ id: String) -> String { "boathouse.embedSize.\(id)" }
    private static func clamp(_ h: CGFloat, _ screen: CGFloat) -> CGFloat { min(max(minH, screen * 0.95), max(minH, h)) }
    private var fallback: CGFloat { min(Self.maxH, max(Self.minH, (UIScreen.main.bounds.height * 0.7).rounded())) }
    private var h: CGFloat { height ?? CGFloat(UserDefaults.standard.double(forKey: Self.key(id)).nonZero ?? fallback) }

    private func resize(by delta: CGFloat) {
        let next = Self.clamp(h + delta, UIScreen.main.bounds.height)
        height = next
        UserDefaults.standard.set(Double(next), forKey: Self.key(id))
    }

    var body: some View {
        if failed || noPage {
            OpenRow(icon: "macwindow", title: title, subtitle: noPage ? "Open on your computer" : "Canvas" + (version.map { " · v\($0)" } ?? ""), action: open)
        } else {
            VStack(spacing: 0) {
                HStack(spacing: 6) {
                    Image(systemName: "macwindow").font(.footnote).foregroundStyle(Theme.accent).accessibilityHidden(true)
                    Text(title).font(.caption.weight(.medium)).lineLimit(1)
                    if let version { Text("v\(version)").font(.caption2).foregroundStyle(Theme.text3) }
                    Spacer(minLength: 0)
                    Button(action: open) { Image(systemName: "arrow.up.right.square").tapTarget() }
                        .accessibilityLabel("Open in panel")
                }
                .padding(.leading, Metrics.inner).frame(minHeight: Metrics.tap)
                Divider()
                if let picture {
                    Button(action: open) {
                        Color.clear
                            .frame(height: CGFloat(CanvasPicture.height(width: width, pictureWidth: picture.size.width, pictureHeight: picture.size.height)))
                            .frame(maxWidth: .infinity)
                            .overlay(alignment: .top) { Image(uiImage: picture).resizable().frame(width: width, height: width * picture.size.height / max(1, picture.size.width)) }
                            .clipped()
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Picture of \(title)")
                    .accessibilityHint("Opens it full size")
                } else {
                Group {
                    if let html { OfflineWebView(html: html) } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
                }
                .frame(height: html == nil ? Self.minH : h)
                if html != nil {
                Capsule().fill(Theme.text3.opacity(0.5)).frame(width: 36, height: 4)
                    .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                    .accessibilityElement().accessibilityLabel("Resize canvas")
                    .accessibilityAdjustableAction { direction in
                        switch direction {
                        case .increment: resize(by: 100)
                        case .decrement: resize(by: -100)
                        @unknown default: break
                        }
                    }
                    .gesture(DragGesture(minimumDistance: 2).onChanged { g in
                        let start = dragStart ?? h
                        dragStart = start
                        height = Self.clamp(start + g.translation.height, UIScreen.main.bounds.height)
                    }.onEnded { _ in
                        dragStart = nil
                        UserDefaults.standard.set(Double(h), forKey: Self.key(id))
                    })
                    .onTapGesture(count: 2) { UserDefaults.standard.removeObject(forKey: Self.key(id)); height = fallback }
                }
                }
            }
            .background(GeometryReader { g in Color.clear.onAppear { width = g.size.width }.onChange(of: g.size.width) { _, w in width = w } })
            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 0.5))
            .task(id: "\(version ?? 0)-\(scheme == .dark)") {
                guard let api = state.api else { return }
                do {
                    let data = try await api.canvasPicture(id, version: version, dark: scheme == .dark)
                    if let img = UIImage(data: data) { picture = img; return }
                } catch APIError.notFound {} catch { if picture != nil { return } }
                picture = nil
                do {
                    let doc = try await api.canvas(id)
                    if let page = doc.offlinePage { html = page } else { noPage = true }
                } catch { failed = true }
            }
        }
    }
}

private extension Double { var nonZero: Double? { self == 0 ? nil : self } }
