import BoathouseKit
import SwiftUI

/// What your Bots can use. Read-only on the phone: sign-in, tool policies and installs happen on the Mac.
struct AppsView: View {
    @Environment(AppState.self) private var state
    @State private var apps: [AppRow] = []
    @State private var skills: [SkillRow] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            if apps.isEmpty && skills.isEmpty { LoadNote(error: error, empty: loaded ? "No apps" : nil, retry: { Task { await load() } }, loading: true).listRowBackground(Color.clear) }
            group("Connected accounts", apps.filter { $0.kind == "account" })
            group("MCP servers", apps.filter { $0.kind == "mcp" })
            if !skills.isEmpty {
                Section("Skills") {
                    ForEach(skills) { s in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack { Text(s.name).font(.subheadline.weight(.medium)); Spacer(); Pill(text: s.status == "ok" ? "Ready" : "Review changes", tone: s.status == "ok" ? .ok : .warn) }
                            if let d = s.description { Text(d).font(.footnote).foregroundStyle(Theme.text3).lineLimit(3) }
                        }
                    }
                }
            }
            group("Built in", apps.filter { $0.kind == "builtin" })
            Section { Text("Sign in, tool policies and installs are on your Mac.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .parityChrome("Apps")
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func group(_ title: String, _ rows: [AppRow]) -> some View {
        if !rows.isEmpty {
            Section(title) {
                ForEach(rows) { r in
                    DisclosureGroup {
                        if let d = r.description, !d.isEmpty { Text(d).font(.footnote).foregroundStyle(Theme.text2) }
                        let users = (r.usedBy ?? []).map { state.name(of: $0) }
                        Text(users.isEmpty ? "No Bot uses it yet." : "Used by " + users.joined(separator: ", ")).font(.caption).foregroundStyle(Theme.text3)
                    } label: {
                        HStack {
                            VStack(alignment: .leading) { Text(r.name).font(.subheadline.weight(.medium)); if let a = r.account { Text(a.label).font(.caption).foregroundStyle(Theme.text3) } }
                            Spacer()
                            Pill(text: r.pill, tone: r.pill == "Connected" ? .ok : r.pill == "Error" ? .bad : r.pill.hasPrefix("Needs") || r.pill == "Review changes" ? .warn : .plain)
                        }
                    }
                }
            }
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        do { apps = try await api.apps(); error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        skills = (try? await api.skills()) ?? skills
        loaded = true
    }
}
