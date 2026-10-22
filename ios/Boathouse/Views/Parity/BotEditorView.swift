import BoathouseKit
import SwiftUI

/// Bot editor with Tweaker mode off: General and Proactivity only. Saves with PATCH /api/agents/:id.
struct BotEditorView: View {
    @Environment(AppState.self) private var state
    let id: String
    enum Tab: String, CaseIterable, Identifiable { case general = "General", proactivity = "Proactivity"; var id: String { rawValue } }
    @State private var tab: Tab = .general
    @State private var form: BotEditorForm?
    @State private var busy = false

    private var agent: Agent? { state.agent(id) }

    var body: some View {
        Group {
            if let agent, form != nil {
                Form {
                    Section { Picker("Section", selection: $tab) { ForEach(Tab.allCases) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented) }
                        .listRowBackground(Color.clear)
                    if tab == .general { general(agent) } else { proactivity }
                    if let e = form?.error { Section { Text(e).foregroundStyle(Theme.bad).font(.footnote) } }
                    if !state.canWrite { Section { Text("Saving is off while you are offline.").font(.footnote).foregroundStyle(Theme.warn) } }
                }
            } else {
                LoadNote(error: nil, empty: "This Bot is not on the boathouse any more.")
            }
        }
        .parityChrome(agent?.name ?? "Bot")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Save") { save() }.disabled(busy || !state.canWrite || form?.error != nil || form == nil) } }
        .onAppear { if form == nil, let a = agent { form = BotEditorForm(a) } }
    }

    private func binding<T>(_ kp: WritableKeyPath<BotEditorForm, T>, _ fallback: T) -> Binding<T> {
        Binding(get: { form?[keyPath: kp] ?? fallback }, set: { form?[keyPath: kp] = $0 })
    }

    @ViewBuilder private func general(_ agent: Agent) -> some View {
        Section("Name") { TextField("Name", text: binding(\.name, "")) }
        Section {
            TextField("Role", text: binding(\.role, ""), prompt: Text(agent.role ?? "Auto"))
        } header: { Text("Role") } footer: { Text("Up to \(BotEditorForm.roleMax) characters. Clear it to let Boathouse write one.") }
        Section("Instructions") { TextEditor(text: binding(\.instructions, "")).frame(minHeight: 160) }
        Section("Color") {
            Picker("Color", selection: binding(\.color, "")) {
                ForEach(colorChoices(agent), id: \.hex) { c in Label(c.name, systemImage: "circle.fill").tint(Color(hex: c.hex)).tag(c.hex) }
            }
        }
    }

    private func colorChoices(_ a: Agent) -> [(name: String, hex: String)] {
        let cur = a.color ?? ""
        return BotColors.all.contains { $0.hex.lowercased() == cur.lowercased() } || cur.isEmpty ? BotColors.all : [("Current", cur)] + BotColors.all
    }

    @ViewBuilder private var proactivity: some View {
        Section {
            Toggle("Heartbeat", isOn: binding(\.heartbeatOn, false))
            if form?.heartbeatOn == true {
                Picker("How often", selection: binding(\.heartbeatMinutes, 120)) {
                    ForEach(form?.intervalChoices ?? BotEditorForm.intervals, id: \.self) { Text(BotEditorForm.intervalLabel($0)).tag($0) }
                }
            }
        } footer: { Text("Lets the Bot check in on its own and speak up when something needs you.") }
        Section {
            Toggle("Active hours", isOn: binding(\.activeHoursOn, false))
            if form?.activeHoursOn == true {
                DatePicker("From", selection: timeBinding(\.activeStart), displayedComponents: .hourAndMinute)
                DatePicker("Until", selection: timeBinding(\.activeEnd), displayedComponents: .hourAndMinute)
            }
        }
        Section {
            Toggle("Daily digest", isOn: binding(\.digestOn, false))
            if form?.digestOn == true { DatePicker("Digest time", selection: timeBinding(\.digestTime), displayedComponents: .hourAndMinute) }
        }
    }

    private func timeBinding(_ kp: WritableKeyPath<BotEditorForm, String>) -> Binding<Date> {
        Binding(get: { HHMM.date(form?[keyPath: kp] ?? "09:00") }, set: { form?[keyPath: kp] = HHMM.string($0) })
    }

    private func save() {
        guard let agent, let form else { return }
        let patch = form.patch(against: agent)
        if patch == AgentPatch() { state.path.removeLast(); return }
        busy = true
        Task {
            let ok = await state.attempt { _ = try await state.api?.updateAgent(id, patch); await state.refresh() }
            busy = false
            if ok { state.show("Saved."); if !state.path.isEmpty { state.path.removeLast() } }
        }
    }
}

extension Color {
    init(hex: String) {
        let v = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
