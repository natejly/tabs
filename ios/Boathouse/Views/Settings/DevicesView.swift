import BoathouseKit
import SwiftUI

/// Paired devices; revoke any other one (never this phone, never the home computer).
struct DevicesView: View {
    @Environment(AppState.self) private var state
    @State private var devices: [Device] = []
    @State private var myId: String?
    @State private var revoking: Device?
    @State private var renaming: Device?
    @State private var newName = ""
    /// Shown in the list: a second alert is lost while the Rename alert closes, and a toast sits behind this sheet.
    @State private var renameError: String?
    @State private var error: String?

    var body: some View {
        Form {
            if let renameError { Text(renameError).font(.footnote).foregroundStyle(Theme.bad) }
            Section {
                ForEach(devices) { d in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(d.id == myId ? "\(d.label) (this phone)" : d.label).foregroundStyle(Theme.text)
                            Text(d.grant == "owner" ? "\(d.kind) · Full control" : d.grant == "device" ? "\(d.kind) · Limited" : d.kind).font(.caption).foregroundStyle(Theme.text3)
                        }
                        Spacer()
                    }
                    .swipeActions {
                        if d.revocable && d.id != myId && d.kind != "home" { Button("Revoke", role: .destructive) { revoking = d } }
                        if state.isOwner && state.canWrite { Button("Rename") { newName = d.label; renaming = d } }
                    }
                }
            } header: { Text("Devices") } footer: { Text((state.isOwner ? "Swipe a device to rename or revoke it." : "Swipe a device to revoke it.") + " The home computer cannot be revoked from here.") }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Devices").navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .alert("Could not complete that", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK") {}
        } message: { Text(error ?? "") }
        .alert("Rename device", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Save") { if let d = renaming { Task { await rename(d) } } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Leave it blank to use the device's own name.") }
        .confirmationDialog("Revoke \(revoking?.label ?? "")?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), titleVisibility: .visible) {
            Button("Revoke", role: .destructive) { if let d = revoking { Task { await revoke(d) } } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("This signs the device out everywhere, right now.") }
    }

    private func load() async {
        guard let api = state.api else { return }
        do {
            if myId == nil { myId = try await api.me().deviceId }
            devices = try await api.devices()
        } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }

    private func rename(_ d: Device) async {
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let api = state.api else { return }
        renameError = nil
        do { try await api.renameDevice(d.id, name: name.isEmpty ? nil : String(name.prefix(60))) } catch { renameError = "Not renamed. \(OwnerOnly.text(error, doing: "rename it"))"; return }
        await load()
    }

    private func revoke(_ d: Device) async {
        guard await Lock.authenticate(reason: "Revoke \(d.label)") else { return }
        guard let api = state.api else { return }
        do { try await api.revokeDevice(d.id) } catch { self.error = Visibility.errorText(error.localizedDescription) }
        await load()
    }
}
