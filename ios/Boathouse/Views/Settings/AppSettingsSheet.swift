import AVFoundation
import BoathouseKit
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
                    NavigationLink { ServersView() } label: { LabeledContent("Server", value: state.creds?.url.host ?? "-") }
                    if let m = state.banner.message { Text(m).foregroundStyle(Theme.warn) } else { Text("Connected").foregroundStyle(Theme.ok) }
                }

                VoiceSettingsSection()

                Section {
                    Button("Stop everything", role: .destructive) { confirmStop = true }
                } footer: { Text("Stops every Bot, denies pending approvals and pauses routines. Resume on your Mac.") }

                Section { Button("Forget this server", role: .destructive) { confirmUnpair = true } }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("Boathouse").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .onAppear { lock = state.lockEnabled }
            .confirmationDialog("Stop everything?", isPresented: $confirmStop, titleVisibility: .visible) {
                Button("Stop everything", role: .destructive) { Task { await state.stopAll(); dismiss() } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("You can only resume on your Mac.") }
            .confirmationDialog("Forget this server?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("Forget", role: .destructive) { dismiss(); state.unpair() }
                Button("Cancel", role: .cancel) {}
            }             message: { Text("The token is removed from this phone, the server is asked to revoke it, and unsent messages are discarded.") }
        }
    }
}

/// Choose a voice and see which engine the Mac is using. The engine itself is changed on the Mac.
struct VoiceSettingsSection: View {
    @Environment(AppState.self) private var state
    @State private var info: VoiceInfo?
    @State private var picked = VoiceStore.picked

    private var deviceVoices: [AVSpeechSynthesisVoice] {
        let lang = AVSpeechSynthesisVoice.currentLanguageCode()
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == lang }
        return Array((all.isEmpty ? AVSpeechSynthesisVoice.speechVoices() : all).prefix(12))
    }

    var body: some View {
        Section {
            LabeledContent("Engine", value: VoicePick.engine(info))
            Picker("Voice", selection: $picked) {
                Text("System").tag("device:")
                ForEach(deviceVoices, id: \.identifier) { v in Text(v.name).tag("device:\(v.identifier)") }
                if let voices = info?.openaiVoices, !voices.isEmpty {
                    ForEach(voices, id: \.self) { v in Text(v).tag("openai:\(v)") }
                }
            }
        } header: { Text("Voice") }
        .onChange(of: picked) { _, v in VoiceStore.picked = v }
        .task { info = try? await state.api?.voiceInfo() }
    }
}
