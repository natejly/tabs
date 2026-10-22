import SwiftUI

/// The app's own settings (not the server's Settings pages).
struct AppSettingsSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var lock = true
    @State private var confirmStop = false
    @State private var confirmUnpair = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Require Face ID", isOn: $lock).onChange(of: lock) { _, v in state.lockEnabled = v }
                } footer: { Text("Face ID or your passcode is asked each time Boathouse opens.") }

                Section {
                    LabeledContent("Server", value: state.creds?.url.host ?? "-")
                    if let m = state.banner.message { Text(m).foregroundStyle(Theme.warn) } else { Text("Connected").foregroundStyle(Theme.ok) }
                }

                Section {
                    Button("Stop everything", role: .destructive) { confirmStop = true }
                } footer: { Text("Stops every Bot, denies pending approvals and pauses routines. Resume on your Mac.") }

                Section { Button("Unpair this phone", role: .destructive) { confirmUnpair = true } }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("Boathouse").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .onAppear { lock = state.lockEnabled }
            .confirmationDialog("Stop everything?", isPresented: $confirmStop, titleVisibility: .visible) {
                Button("Stop everything", role: .destructive) { Task { await state.stopAll(); dismiss() } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("You can only resume on your Mac.") }
            .confirmationDialog("Unpair this phone?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("Unpair", role: .destructive) { dismiss(); state.unpair() }
                Button("Cancel", role: .cancel) {}
            } message: { Text("The token is removed from this phone. Revoke it on your Mac too if the phone is lost.") }
        }
    }
}
