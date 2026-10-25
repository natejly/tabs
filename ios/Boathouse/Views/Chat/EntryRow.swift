import BoathouseKit
import SwiftUI

struct ReplyDraft: Equatable { var entryId: String; var quote: String }

struct EntryRow: View {
    let entry: Entry
    let agentId: String
    var entries: [Entry] = []
    var stopIds: Set<String> = []
    @Binding var reply: ReplyDraft?
    @Binding var viewing: ViewerItem?
    var scrollTo: (String) -> Void = { _ in }

    var body: some View {
        switch entry.body {
        case .userMessage(let m): UserBubble(entry: entry, m: m, entries: entries, reply: $reply, viewing: $viewing, scrollTo: scrollTo)
        case .assistantText(let m):
            if m.streaming == true { TypingDots() } // simple chat shows the bubble once it is finished
            else if !m.text.isEmpty {
                AssistantBubble(entry: entry, m: m, entries: entries, stop: stopIds.contains(entry.entryId), reply: $reply, scrollTo: scrollTo)
            }
        case .approval(let a): ApprovalCardView(approval: a, agentId: agentId)
        case .routineReport(let r):
            Card { VStack(alignment: .leading, spacing: 6) {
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
        case .notice(let n): Text(n.text).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity)
        case .eventLine(let e): Text(e.text).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity).multilineTextAlignment(.center)
        case .error(let e):
            Text(Visibility.errorText(e.message)).font(.subheadline).foregroundStyle(Theme.bad)
                .padding(10).frame(maxWidth: .infinity, alignment: .leading).background(Theme.bad.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
        case .document(let d):
            OpenRow(icon: "file", title: d.title, subtitle: "Document") { viewing = ViewerItem(kind: .document(d.documentId), title: d.title) }
        case .artifact(let a):
            OpenRow(icon: a.type == "canvas" ? "panel" : "file", title: a.title, subtitle: a.type.capitalized) {
                viewing = ViewerItem(kind: a.type == "canvas" ? .canvas(a.id) : a.type == "doc" ? .document(a.id) : .file(a.id), title: a.title)
            }
        case .outbox(let o):
            Card { VStack(alignment: .leading, spacing: 4) {
                Text(o.status.capitalized).font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
                Text(o.summary).font(.subheadline)
            } }
        case .widget(let w):
            if w.type == "computer.handoff" { HandoffCard(widget: w, entryId: entry.entryId, agentId: agentId) }
            else if w.type == "google.event", let ev = ChatCards.event(w.data) {
                EventResultCard(title: ev.title, when: ev.when, tag: ChatCards.approvedTag(toolUseId: w.toolUseId, title: ev.title, entries: entries))
            } else if let card = ChoiceCard.parse(type: w.type, data: w.data) {
                ChoiceCardView(entryId: entry.entryId, card: card, active: w.state == nil || w.state == "active", note: w.note)
            } else { Card { Text(w.fallback).font(.subheadline) } }
        case .suggestion(let s): SuggestionCard(s: s)
        case .toolCall(let t): BotCard(t: t)
        case .unknown: Text("Open on your Mac to see this.").font(.footnote).foregroundStyle(Theme.text3).padding(10).card()
        case .thinking, .plan, .routineEvent, .taskEvent: EmptyView()
        }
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
                if widget.state != "done" {
                    HStack(spacing: 8) {
                        Button("Open screen") { state.screen = ScreenRoute(id: agentId) }.buttonStyle(AccentButtonStyle())
                        Button("Take control") { state.takeScreen = true; state.screen = ScreenRoute(id: agentId) }.buttonStyle(AccentButtonStyle(filled: false))
                        Button("Cancel") { Task { try? await state.api?.widgetAction(entryId, action: "cancel"); await state.loadTranscript(agentId) } }
                            .font(.subheadline).foregroundStyle(Theme.text2)
                    }
                }
            }
        }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View { content.frame(maxWidth: .infinity, alignment: .leading).padding(12).card() }
}

struct OpenRow: View {
    let icon: String, title: String, subtitle: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                BHIcon(name: icon, size: 20).foregroundStyle(Theme.accent)
                VStack(alignment: .leading, spacing: 1) { Text(title).font(.subheadline.weight(.medium)); Text(subtitle).font(.caption).foregroundStyle(Theme.text3) }
                Spacer(); BHIcon(name: "chevron", size: 14).foregroundStyle(Theme.text3)
            }
            .foregroundStyle(Theme.text).padding(12).card()
        }
    }
}

struct TypingDots: View {
    var body: some View { Text("···").font(.title2).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading) }
}

struct UserBubble: View {
    let entry: Entry
    let m: UserMessageBody
    var entries: [Entry]
    @Binding var reply: ReplyDraft?
    @Binding var viewing: ViewerItem?
    var scrollTo: (String) -> Void
    var body: some View {
        let fromBot = m.from
        VStack(alignment: fromBot == nil ? .trailing : .leading, spacing: 6) {
            if let f = fromBot { Text("From \(f.name)").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3) }
            QuoteButton(entries: entries, replyTo: m.replyTo, scrollTo: scrollTo)
            ForEach(Array((m.images ?? []).enumerated()), id: \.offset) { _, img in
                if let d = Data(base64Encoded: img.dataBase64), let ui = UIImage(data: d) {
                    Image(uiImage: ui).resizable().scaledToFit().frame(maxWidth: 220, maxHeight: 220).clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            ForEach(m.attachments ?? []) { a in
                Button { viewing = ViewerItem(kind: .attachment(a.id), title: a.name) } label: {
                    AttachmentPreview(name: a.name, kind: a.kind, size: a.size, pages: a.pages, cacheKey: a.id, remote: a)
                }.buttonStyle(.plain)
            }
            if !m.text.isEmpty {
                Text(m.text).font(.system(size: 17)).padding(.horizontal, 16).padding(.vertical, 9)
                    .foregroundStyle(Theme.text)
                    .background(fromBot == nil ? Theme.userBubble : Theme.surface2, in: RoundedRectangle(cornerRadius: 18))
            }
            if m.steering == true { Text("Steering…").font(.caption).foregroundStyle(Theme.text3) }
            ReactionPills(entry: entry, reactions: m.reactions)
        }
        .frame(maxWidth: .infinity, alignment: fromBot == nil ? .trailing : .leading)
        .padding(.leading, fromBot == nil ? 48 : 0)
        .contextMenu { ReactionMenu(entry: entry, quote: m.text, reply: $reply) }
    }
}

struct AssistantBubble: View {
    @Environment(AppState.self) private var state
    @Environment(VoiceSession.self) private var voice
    @State private var why = false
    let entry: Entry
    let m: AssistantTextBody
    var entries: [Entry]
    var stop: Bool
    @Binding var reply: ReplyDraft?
    var scrollTo: (String) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if stop {
                Button("Stop") { Task { await state.interrupt(entry.agentId, messageId: m.replyTo) } }
                    .font(.caption.weight(.semibold)).foregroundStyle(Theme.bad)
                    .accessibilityLabel("Stop this reply")
            }
            QuoteButton(entries: entries, replyTo: m.replyTo, scrollTo: scrollTo)
            if let t = m.tag { Text(t).font(.caption).foregroundStyle(Theme.text3) }
            if let p = m.proactive, p.source != "routine" { // routine plumbing is Dev-only
                Button { why = true } label: { Text("Why you're seeing this").font(.caption).foregroundStyle(Theme.accent) }
                    .accessibilityLabel("Why you're seeing this")
                    .alert("Why you're seeing this", isPresented: $why) { Button("OK", role: .cancel) {} } message: { Text(p.why) }
            }
            Group { if m.plain == true { Text(verbatim: m.text) } else { MarkdownText(text: m.text) } }
                .font(.system(size: 17))
            if m.streaming != true && !m.text.isEmpty {
                Button(voice.playing ? "Stop" : "Listen") {
                    if voice.playing { voice.stop() } else { Task { await listen() } }
                }
                .font(.caption).foregroundStyle(Theme.text3)
                .accessibilityLabel(voice.playing ? "Stop reading" : "Read aloud")
            }
            ReactionPills(entry: entry, reactions: m.reactions)
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.border, lineWidth: 0.5))
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.trailing, 32)
        .contextMenu { ReactionMenu(entry: entry, quote: m.text, reply: $reply) }
    }

    private func listen() async {
        switch VoicePick.route(picked: VoiceStore.picked, openaiVoices: (try? await state.api?.voiceInfo())?.openaiVoices ?? []) {
        case .server(let name):
            if let data = try? await state.api?.speak(text: m.text, voice: name), !data.isEmpty { voice.play(data); return }
            voice.speak(m.text, voice: nil)
        case .device(let name):
            voice.speak(m.text, voice: name)
        }
    }
}

struct QuoteButton: View {
    var entries: [Entry]
    var replyTo: String?
    var scrollTo: (String) -> Void
    var body: some View {
        if let replyTo, let q = ChatParity.quote(of: entries, id: replyTo) {
            Button { scrollTo(replyTo) } label: {
                Text(q).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
            }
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
                        Button(r.emoji) { Task { try? await state.api?.react(entry.entryId, emoji: r.emoji, on: false) } }
                            .accessibilityLabel("Remove your reaction")
                    } else {
                        Text(r.emoji).accessibilityLabel("Bot reaction")
                    }
                }
            }
            .font(.system(size: 17)).buttonStyle(.plain)
            .padding(.horizontal, 10).padding(.vertical, 4)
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
        ForEach(reactionEmoji, id: \.self) { emoji in
            Button(emoji) { Task { try? await state.api?.react(entry.entryId, emoji: emoji, on: true) } }
        }
        Button("Reply") { reply = ReplyDraft(entryId: entry.entryId, quote: ChatParity.quote(of: [entry], id: entry.entryId) ?? String(quote.prefix(120))) }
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
                        ForEach(card.options) { o in
                            Button { toggle(o.id) } label: {
                                HStack {
                                    Image(systemName: picked.contains(o.id) ? "checkmark.circle.fill" : "circle")
                                    Text(o.label)
                                    Spacer()
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(o.label)
                            .accessibilityAddTraits(picked.contains(o.id) ? .isSelected : [])
                        }
                        if card.other { TextField("Other", text: $other).textFieldStyle(.roundedBorder).accessibilityLabel("Other") }
                        Button("Send") { Task { await send() } }.buttonStyle(AccentButtonStyle()).disabled(busy || !state.canWrite || !canSend)
                            .accessibilityLabel("Send answer")
                    case .confirm(let label):
                        HStack {
                            Button(label) { act("confirm") }.buttonStyle(AccentButtonStyle()).accessibilityLabel(label)
                            Button("No") { act("decline") }.buttonStyle(AccentButtonStyle(filled: false)).accessibilityLabel("No")
                        }.disabled(busy || !state.canWrite)
                    }
                    Button("Dismiss") { act("dismiss") }.font(.caption).foregroundStyle(Theme.text3).disabled(busy || !state.canWrite)
                        .accessibilityLabel("Dismiss")
                } else if let note, !note.isEmpty {
                    HStack(spacing: 6) {
                        BHIcon(name: "check", size: 13).foregroundStyle(Theme.ok)
                        Text(note).font(.subheadline)
                    }
                }
            }
        }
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

/// Paragraphs through AttributedString(markdown:), fenced code as monospace blocks.
struct MarkdownText: View {
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(MarkdownBlocks.split(text).enumerated()), id: \.offset) { _, b in
                switch b {
                case .paragraph(let p):
                    if let a = try? AttributedString(markdown: p, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) { Text(a) } else { Text(p) }
                case .code(_, let c):
                    ScrollView(.horizontal) { Text(c).font(.system(.footnote, design: .monospaced)).padding(10) }
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.border, lineWidth: 0.5))
                }
            }
        }
        .textSelection(.enabled)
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
                    Button("Accept") { run { _ = try await state.api?.acceptSuggestion(s.suggestionId) } }.buttonStyle(AccentButtonStyle())
                    Button("Dismiss") { run { _ = try await state.api?.dismissSuggestion(s.suggestionId) } }.buttonStyle(AccentButtonStyle(filled: false))
                }.disabled(busy || !state.banner.canWrite)
            } else { Text(s.status.capitalized + (s.note.map { " · \($0)" } ?? "")).font(.caption).foregroundStyle(Theme.text3) }
        } }
    }
    private func run(_ f: @escaping () async throws -> Void) {
        busy = true
        Task { defer { busy = false }; do { try await f() } catch { state.show(error.localizedDescription) } }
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
