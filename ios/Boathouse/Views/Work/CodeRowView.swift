import BoathouseKit
import SwiftUI

/// One transcript row of a coding session: your messages and the Bot's as bubbles, thinking and tool calls as quiet collapsible lines.
struct CodeRowView: View {
    let row: CodeRow
    var sessionId = ""
    /// Queued messages only: take it back into the composer (edit) or drop it.
    var onEdit: (CodeRow) -> Void = { _ in }
    var onRemove: (CodeRow) -> Void = { _ in }
    @State private var open = false

    var body: some View {
        if row.depth > 0 {
            HStack(alignment: .top, spacing: 8) {
                Rectangle().fill(Theme.border).frame(width: 2)
                content
            }.padding(.leading, 6)
        } else { content }
    }

    @ViewBuilder private var content: some View {
        switch row.kind {
        case .owner:
            VStack(alignment: .trailing, spacing: 2) {
                Text(row.text).font(.body).padding(.horizontal, 12).padding(.vertical, 8)
                    .opacity(row.queued ? 0.6 : 1)
                    .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Theme.radiusBubble))
                    .contextMenu { if row.queued { Button("Edit") { onEdit(row) }; Button("Remove", role: .destructive) { onRemove(row) } } }
                if row.queued {
                    HStack(spacing: 10) {
                        Text("Queued: waits for the current step").font(.caption2).foregroundStyle(Theme.text3)
                        Button("Edit") { onEdit(row) }.font(.caption2)
                        Button("Remove", role: .destructive) { onRemove(row) }.font(.caption2)
                    }
                } else if row.undelivered {
                    Text("Never sent: the session ended first").font(.caption2).foregroundStyle(Theme.warn)
                }
            }.frame(maxWidth: .infinity, alignment: .trailing)
        case .typed:
            Text("Typed in the terminal: \(row.text)").font(.footnote).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading)
        case .media:
            VStack(alignment: .leading, spacing: 6) {
                ForEach(row.files) { CodeThumb(sessionId: sessionId, file: $0, tool: false) }
                if !row.text.isEmpty { Text(row.text).font(.body).textSelection(.enabled) }
            }.frame(maxWidth: .infinity, alignment: .leading)
        case .bot, .system:
            Text(row.text).font(.footnote).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading)
        case .assistant:
            VStack(alignment: .leading, spacing: 2) {
                if let a = row.agent { Text(a).font(.caption2).foregroundStyle(Theme.text3) }
                Text(row.text).font(.body).textSelection(.enabled)
            }.frame(maxWidth: .infinity, alignment: .leading)
        case .thinking:
            DisclosureGroup(isExpanded: $open) { Text(row.text).font(.footnote).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading) } label: {
                Text("Thinking").font(.footnote).foregroundStyle(Theme.text3)
            }
        case .tool(let name, let summary, let result, let isError):
            VStack(alignment: .leading, spacing: 4) {
                Button { open.toggle() } label: {
                    HStack(spacing: 6) {
                        Image(systemName: result == nil ? "ellipsis" : isError ? "xmark.circle" : "checkmark.circle").foregroundStyle(isError ? Theme.bad : Theme.text3)
                        Text(name).font(.footnote.weight(.semibold)).foregroundStyle(Theme.text2)
                        Text(summary).font(.footnote.monospaced()).foregroundStyle(Theme.text3).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 0)
                    }
                }.buttonStyle(.plain)
                if !row.images.isEmpty { ForEach(row.images) { CodeThumb(sessionId: sessionId, file: $0, tool: true) } }
                if open, let r = result, !r.isEmpty {
                    ScrollView(.horizontal) { Text(r).font(.caption.monospaced()).foregroundStyle(isError ? Theme.bad : Theme.text2).textSelection(.enabled) }
                        .padding(8).background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        case .turnEnd(let failed, let stopped):
            Text(failed ? "Turn failed" : stopped ? "Stopped" : "Turn finished").font(.caption2).foregroundStyle(failed ? Theme.bad : Theme.text3).frame(maxWidth: .infinity)
        }
    }
}

/// A picture a tool returned, or a file the agent sent: pictures draw inline, anything else is a named chip (the bytes are fetched only for pictures).
struct CodeThumb: View {
    @Environment(AppState.self) private var state
    let sessionId: String
    let file: CodeFileRef
    let tool: Bool
    @State private var image: UIImage?
    @State private var failed = false
    private var isImage: Bool { tool || file.kind == "image" }

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 280).clipShape(RoundedRectangle(cornerRadius: 10)) }
            else if isImage && !failed { ProgressView().frame(height: 60) }
            else { Label(file.name ?? file.id, systemImage: file.kind == "pdf" ? "doc.richtext" : "doc").font(.footnote).foregroundStyle(Theme.text2).padding(8).background(Theme.surface, in: RoundedRectangle(cornerRadius: 8)) }
        }
        .task {
            guard isImage, image == nil, let api = state.api else { return }
            if let d = try? await api.codeFileBytes(sessionId, tool: tool, name: file.id), let ui = UIImage(data: d) { image = ui } else { failed = true }
        }
    }
}
