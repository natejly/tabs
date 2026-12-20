import BoathouseKit
import SwiftUI

/// One transcript row of a coding session: your messages and the Bot's as bubbles, thinking and tool calls as quiet collapsible lines.
struct CodeRowView: View {
    let row: CodeRow
    @State private var open = false

    var body: some View {
        switch row.kind {
        case .owner:
            Text(row.text).font(.body).padding(.horizontal, 12).padding(.vertical, 8)
                .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Theme.radiusBubble))
                .frame(maxWidth: .infinity, alignment: .trailing)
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
