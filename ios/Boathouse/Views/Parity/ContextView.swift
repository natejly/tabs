import BoathouseKit
import SwiftUI

/// Context window breakdown for a single Bot — mirrors the desktop Context tab.
struct ContextView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    @State private var ctx: ContextResponse?
    @State private var panel: CtxPanelResponse?
    @State private var error: String?
    @State private var active: String = "chat"

    var body: some View {
        List {
            if let ctx {
                Section {
                    ContextBarView(ctx: ctx)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 4, trailing: 16))
                    ForEach(tocRows(ctx: ctx, manifestCount: panel?.manifest.count ?? 0), id: \.kind) { row in
                        Button {
                            active = row.kind
                        } label: {
                            HStack {
                                Text(row.label)
                                    .font(.subheadline)
                                    .foregroundStyle(active == row.kind ? Theme.accent : Theme.text)
                                    .fontWeight(active == row.kind ? .semibold : .regular)
                                Spacer()
                                if row.count > 0 {
                                    Text("\(row.count)").font(.caption).foregroundStyle(Theme.text3)
                                        .frame(minWidth: 24, alignment: .trailing)
                                }
                                if row.tokens > 0 {
                                    Text(formatTokens(row.tokens)).font(.caption.monospacedDigit()).foregroundStyle(Theme.text3)
                                        .frame(minWidth: 44, alignment: .trailing)
                                    Text(pct(row.tokens, ctx.window)).font(.caption.monospacedDigit()).foregroundStyle(Theme.text3)
                                        .frame(minWidth: 36, alignment: .trailing)
                                } else {
                                    Text("—").font(.caption).foregroundStyle(Theme.text3)
                                        .frame(minWidth: 80, alignment: .trailing)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                if let sources = ctx.sources {
                    let items = sources.filter { $0.kind == active }
                    if active != "manifest", !items.isEmpty {
                        Section(header: Text(kindLabel(active))) {
                            ForEach(items) { s in
                                SourceRow(source: s, window: ctx.window, isBreakpoint: ctx.breakpoints?.contains(s.id) == true)
                            }
                        }
                    }
                }
                if active == "manifest", let panel {
                    let injected = panel.manifest.filter { $0.how == "injected" }
                    let opened = panel.manifest.filter { $0.how == "opened" }
                    if injected.isEmpty && opened.isEmpty {
                        Section { LoadNote(error: nil, empty: "Nothing from memory, files or the index was used.") }
                    }
                    if !injected.isEmpty {
                        Section(header: Text("Put in the prompt")) {
                            ForEach(injected) { item in ManifestRow(item: item) }
                        }
                    }
                    if !opened.isEmpty {
                        Section(header: Text("Opened by the Bot")) {
                            ForEach(opened) { item in ManifestRow(item: item) }
                        }
                    }
                }
                if let c = ctx.compaction {
                    Section {
                        Text("Summarized \(c.turns) turn\(c.turns == 1 ? "" : "s"): \(formatTokens(c.before)) → \(formatTokens(c.after))")
                            .font(.caption).foregroundStyle(Theme.text3)
                    }
                }
            } else {
                LoadNote(error: error, empty: nil, retry: { Task { await load() } })
                    .listRowBackground(Color.clear)
            }
        }
        .parityChrome("Context")
        .refreshable { await load() }
        .task(id: agentId) { await load() }
    }

    private func load() async {
        guard let api = state.api else { error = "Not connected"; return }
        do {
            let c = try await api.contextWindow(agentId: agentId)
            let p = try? await api.ctxPanel(agentId: agentId)
            ctx = c; panel = p; error = nil
            if let first = tocRows(ctx: c, manifestCount: p?.manifest.count ?? 0).first {
                active = first.kind
            }
        } catch {
            self.error = Visibility.errorText(error.localizedDescription)
        }
    }
}

private struct ContextBarView: View {
    let ctx: ContextResponse
    private var sources: [ContextSource] { ctx.sources ?? [] }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(pct(ctx.used, ctx.window)).font(.title3.monospacedDigit().bold())
                Text("\(formatTokens(ctx.used)) / \(formatTokens(ctx.window))").font(.caption).foregroundStyle(Theme.text3)
            }
            GeometryReader { geo in
                HStack(spacing: 0) {
                    ForEach(legendSources(sources), id: \.id) { s in
                        let w = geo.size.width * CGFloat(min(1, Double(s.tokens) / Double(max(1, ctx.window))))
                        if w > 0 {
                            Rectangle().fill(groupColor(s.group)).frame(width: w)
                        }
                    }
                }
                .clipShape(Capsule())
            }
            .frame(height: 6)
            .background(Theme.border, in: Capsule())
        }
    }

    private func legendSources(_ srcs: [ContextSource]) -> [ContextSource] {
        var out: [ContextSource] = []
        var memTok = 0, toolTok = 0
        var memId = "", toolId = ""
        for s in srcs {
            if s.tokens <= 0 { continue }
            if s.kind == "memory" { memTok += s.tokens; if memId.isEmpty { memId = s.id } }
            else if s.kind == "tools" { toolTok += s.tokens; if toolId.isEmpty { toolId = s.id } }
            else { out.append(s) }
        }
        if memTok > 0 { out.append(ContextSource(id: memId, label: "Memory", group: "memory", kind: "memory", tokens: memTok, cachedTokens: 0)) }
        if toolTok > 0 { out.append(ContextSource(id: toolId, label: "Tools", group: "tools", kind: "tools", tokens: toolTok, cachedTokens: 0)) }
        return out
    }
}

private struct SourceRow: View {
    let source: ContextSource
    let window: Int
    let isBreakpoint: Bool
    @State private var expanded = false
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { expanded.toggle() } label: {
                HStack(spacing: 8) {
                    Circle().fill(groupColor(source.group)).frame(width: 8, height: 8)
                    Text(source.label).font(.subheadline).foregroundStyle(Theme.text).lineLimit(expanded ? nil : 1)
                    Spacer()
                    Text(formatTokens(source.tokens)).font(.caption.monospacedDigit()).foregroundStyle(Theme.text3)
                    Text(pct(source.tokens, window)).font(.caption.monospacedDigit()).foregroundStyle(Theme.text3).frame(minWidth: 36, alignment: .trailing)
                }
                .frame(minHeight: Metrics.tap).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if expanded {
                VStack(alignment: .leading, spacing: 2) {
                    if source.cachedTokens > 0 {
                        Text("Cached: \(formatTokens(source.cachedTokens))").font(.caption).foregroundStyle(Theme.text3)
                    }
                    Text("Group: \(source.group) · Kind: \(source.kind)").font(.caption).foregroundStyle(Theme.text3)
                    if let p = source.plugin { Text("Plugin: \(p)").font(.caption).foregroundStyle(Theme.text3) }
                    if isBreakpoint { Text("Cache breakpoint").font(.caption2).padding(.horizontal, 8).padding(.vertical, 2).background(Theme.accent.opacity(0.15), in: Capsule()).foregroundStyle(Theme.accent) }
                }
                .padding(.leading, 16)
            }
        }
    }
}

private struct ManifestRow: View {
    let item: ManifestItem
    var body: some View {
        HStack(spacing: 8) {
            Text(item.kind).font(.caption2.weight(.semibold)).padding(.horizontal, 8).padding(.vertical, 2)
                .background(Theme.surface2, in: Capsule()).foregroundStyle(Theme.text3)
            Text(item.label).font(.subheadline).foregroundStyle(Theme.text).lineLimit(2)
        }
    }
}

// MARK: - helpers

private struct TocEntry { var kind: String; var label: String; var count: Int; var tokens: Int }

private func tocRows(ctx: ContextResponse, manifestCount: Int) -> [TocEntry] {
    let order = ["system", "tools", "memory", "files", "chat", "results", "summary"]
    var counts: [String: Int] = [:]
    var tokens: [String: Int] = [:]
    for s in ctx.sources ?? [] { counts[s.kind, default: 0] += 1; tokens[s.kind, default: 0] += s.tokens }
    var rows = order.compactMap { k -> TocEntry? in
        guard let c = counts[k] else { return nil }
        return TocEntry(kind: k, label: kindLabel(k), count: c, tokens: tokens[k] ?? 0)
    }
    rows.append(TocEntry(kind: "manifest", label: "Last turn", count: manifestCount, tokens: 0))
    return rows
}

private func kindLabel(_ kind: String) -> String {
    switch kind {
    case "system": return "System"; case "tools": return "Tools"; case "memory": return "Memory"
    case "files": return "Files"; case "chat": return "History"; case "results": return "Results"
    case "summary": return "Summary"; case "manifest": return "Last turn"
    default: return kind.capitalized
    }
}

private func pct(_ n: Int, _ window: Int) -> String {
    guard window > 0 else { return "0%" }
    let p = Double(max(0, n)) / Double(window) * 100
    return p < 10 ? String(format: "%.1g%%", p) : "\(Int(p.rounded()))%"
}

private func formatTokens(_ n: Int) -> String {
    if n >= 1000 { return String(format: "%.1fk", Double(n) / 1000).replacingOccurrences(of: ".0k", with: "k") }
    return "\(n)"
}

private func groupColor(_ group: String) -> Color {
    switch group {
    case "system": return Theme.text3
    case "memory": return Theme.ok
    case "files": return Theme.warn
    case "tools": return Theme.accent
    case "conversation": return Theme.text2.opacity(0.7)
    case "attachments": return Theme.bad
    default: return Theme.info
    }
}
