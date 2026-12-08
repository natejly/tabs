import BoathouseKit
import SwiftUI

/// Backends (paired servers): add by pairing, switch, rename, remove. Each keeps its own offline copy and unsent messages; tokens live in the Keychain.
struct ServersView: View {
    @Environment(AppState.self) private var state
    @State private var switching: Credentials?
    @State private var forgetting: Credentials?
    @State private var editing = false
    @State private var address = ""
    @State private var editError: String?
    @State private var pairing = false
    @State private var renaming: Credentials?
    @State private var newName = ""
    @State private var adding = false
    @State private var addAddress = ""
    @State private var addCode = ""
    @State private var addError: String?

    var body: some View {
        Form {
            Section {
                ForEach(state.servers, id: \.url) { c in
                    let active = c.url == state.creds?.url
                    Button { if !active { switching = c } } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text(c.displayName).foregroundStyle(Theme.text)
                                    if c.main == true { tag("Main") }
                                    if state.saved.defaultURL == c.url { tag("Default") }
                                }
                                Text(c.token.isEmpty ? "Pair again · " + c.url.absoluteString : c.url.absoluteString).font(.caption).foregroundStyle(c.token.isEmpty ? Theme.warn : Theme.text3)
                                if active { Text(state.banner == .none ? (state.isOwner ? "Connected · full control" : "Connected · limited access") : (state.banner.message(server: c.displayName) ?? "")).font(.caption).foregroundStyle(Theme.text3) }
                            }
                            Spacer()
                            if active { Image(systemName: "checkmark").foregroundStyle(Theme.accent).accessibilityLabel("Current server") }
                        }
                    }
                    .swipeActions {
                        Button("Remove", role: .destructive) { forgetting = c }
                        Button("Rename") { newName = c.alias ?? ""; renaming = c }.tint(Theme.accent)
                        Button("Make default") { state.setDefault(c) }.tint(.gray)
                    }
                    .contextMenu {
                        Button("Rename") { newName = c.alias ?? ""; renaming = c }
                        Button("Make default") { state.setDefault(c) }
                    }
                }
            } header: { Text("Backends") } footer: { Text("Swipe to rename or remove. Each backend keeps its own offline copy and unsent messages.") }

            Section {
                if state.creds != nil { Button("Edit address") { address = state.creds?.url.absoluteString ?? ""; editError = nil; editing = true } }
                Button("Re-pair this server") { pairing = true }.disabled(state.creds == nil)
                Button("Add a backend (pair)") { pairing = true }
                Button("Add by address and code") { addAddress = ""; addCode = ""; addError = nil; adding = true }
            }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Backends").navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $pairing) { PairingView() }
        .alert("Rename backend", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField(renaming?.instanceName ?? "Name", text: $newName)
            Button("Save") { if let c = renaming { state.rename(c, to: newName) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Only this phone sees the name. Leave it blank to use the server's own.") }
        .alert("Add a backend", isPresented: $adding) {
            TextField("http://100.x.y.z:4000", text: $addAddress).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            TextField("Pairing code", text: $addCode).keyboardType(.numberPad)
            Button("Add") { Task { await add() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Pairs this phone with another server. It is added to the list; your current backend stays active.") }
        .alert("Could not add the backend", isPresented: Binding(get: { addError != nil }, set: { if !$0 { addError = nil } })) {
            Button("OK") {}
        } message: { Text(addError ?? "") }
        .alert("Edit address", isPresented: $editing) {
            TextField("http://100.x.y.z:4000", text: $address).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            Button("Save") { Task { await save() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Same backend, new address. This phone's pairing is kept if the new address accepts it.") }
        .alert("Could not change the address", isPresented: Binding(get: { editError != nil }, set: { if !$0 { editError = nil } })) {
            Button("OK") {}
        } message: { Text(editError ?? "") }
        .confirmationDialog("Switch server?", isPresented: Binding(get: { switching != nil }, set: { if !$0 { switching = nil } }), titleVisibility: .visible) {
            Button("Switch") { if let c = switching { state.switchServer(to: c) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Your unsent messages and offline copy for each backend are kept.") }
        .confirmationDialog("Remove this backend?", isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }), titleVisibility: .visible) {
            Button("Remove", role: .destructive) { if let c = forgetting { Task { await state.remove(c) } } }
            if let c = forgetting, state.unsentCount(for: c) > 0 {
                Button("Remove and discard \(state.unsentCount(for: c)) unsent", role: .destructive) { Task { await state.remove(c, discardUnsent: true) } }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The token is removed from this phone and the server is asked to revoke it. Its offline copy is deleted. Unsent messages are kept, and go out if you pair this server again.") }
    }

    private func tag(_ t: String) -> some View {
        Text(t).font(.caption2).foregroundStyle(Theme.accent).padding(.horizontal, 6).padding(.vertical, 1).background(Theme.accent.opacity(0.15), in: Capsule())
    }

    private func add() async {
        guard let u = PairingInput.normalizeURL(addAddress) else { addError = PairingInput.problem(addAddress) ?? "That address does not look right."; return }
        do { try await state.pair(url: u, code: addCode, makeActive: false) } catch { addError = Visibility.errorText(error.localizedDescription) }
    }

    private func save() async {
        guard let u = PairingInput.normalizeURL(address) else { editError = "That address does not look right."; return }
        do { try await state.editServerURL(u) } catch { editError = Visibility.errorText(error.localizedDescription) }
    }
}
