import BoathouseKit
import SwiftUI

/// Saved servers: switch, forget, edit the active address, pair another.
struct ServersView: View {
    @Environment(AppState.self) private var state
    @State private var switching: Credentials?
    @State private var forgetting: Credentials?
    @State private var editing = false
    @State private var address = ""
    @State private var editError: String?
    @State private var pairing = false

    var body: some View {
        Form {
            Section {
                ForEach(state.servers, id: \.url) { c in
                    let active = c.url == state.creds?.url
                    Button { if !active { switching = c } } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.url.host ?? c.url.absoluteString).foregroundStyle(Theme.text)
                                Text(c.url.absoluteString).font(.caption).foregroundStyle(Theme.text3)
                            }
                            Spacer()
                            if active { Image(systemName: "checkmark").foregroundStyle(Theme.accent).accessibilityLabel("Current server") }
                        }
                    }
                    .swipeActions { Button("Forget", role: .destructive) { forgetting = c } }
                }
            } header: { Text("Servers") } footer: { Text("Switching servers discards messages that have not been sent yet.") }

            Section {
                if state.creds != nil { Button("Edit address") { address = state.creds?.url.absoluteString ?? ""; editError = nil; editing = true } }
                Button("Re-pair this server") { pairing = true }.disabled(state.creds == nil)
                Button("Pair a new server") { pairing = true }
            }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Servers").navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $pairing) { PairingView() }
        .alert("Edit address", isPresented: $editing) {
            TextField("https://your-mac.your-tailnet.ts.net", text: $address).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            Button("Save") { Task { await save() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Same Mac, new address. This phone's pairing is kept if the new address accepts it.") }
        .alert("Could not change the address", isPresented: Binding(get: { editError != nil }, set: { if !$0 { editError = nil } })) {
            Button("OK") {}
        } message: { Text(editError ?? "") }
        .confirmationDialog("Switch server?", isPresented: Binding(get: { switching != nil }, set: { if !$0 { switching = nil } }), titleVisibility: .visible) {
            Button("Switch") { if let c = switching { state.switchServer(to: c) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Unsent messages and the offline copy for the current server are discarded.") }
        .confirmationDialog("Forget this server?", isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }), titleVisibility: .visible) {
            Button("Forget", role: .destructive) { if let c = forgetting { state.forget(c) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The token is removed from this phone and the server is asked to revoke it. If this is the current server, unsent messages are discarded.") }
    }

    private func save() async {
        guard let u = PairingInput.normalizeURL(address) else { editError = "That address does not look right."; return }
        do { try await state.editServerURL(u) } catch { editError = Visibility.errorText(error.localizedDescription) }
    }
}
