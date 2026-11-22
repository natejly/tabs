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
                    NavigationLink { DevicesView() } label: { Text("Devices") }
                    if let m = state.banner.message { Text(m).foregroundStyle(Theme.warn) } else { Text("Connected").foregroundStyle(Theme.ok) }
                }

                AppearanceSection()

                VoiceSettingsSection()

                Section {
                    Button("Stop everything", role: .destructive) { confirmStop = true }
                } footer: { Text("Stops every Bot, denies pending approvals and pauses routines. Resume on your Mac.") }

                Section {
                    Button("Forget this server", role: .destructive) { confirmUnpair = true }
                } footer: {
                    if let e = state.creds?.expiresAt, state.creds?.token.isEmpty == false {
                        Text("Signed in · expires \(e.formatted(.relative(presentation: .named)))")
                    }
                }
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
    @State private var onDevice = VoiceStore.transcriber == .apple
    @State private var ackMs: Int?

    var body: some View {
        Section {
            Picker("Voice", selection: $picked) {
                Text("System").tag("device:")
                ForEach(VoiceStore.deviceVoices, id: \.identifier) { v in Text(v.name).tag("device:\(v.identifier)") }
                if let voices = info?.openaiVoices, !voices.isEmpty {
                    ForEach(voices, id: \.self) { v in Text(v).tag("openai:\(v)") }
                }
            }
            Toggle("On-device transcription", isOn: $onDevice)
            Picker("Quick acknowledgement", selection: $ackMs) {
                ForEach(AutonomyModel.voiceAckChoices, id: \.ms) { Text($0.label).tag($0.ms) }
            }.disabled(!state.canWrite)
            // No Models page on the phone, so the hint has no button: the key is added on the Mac.
            ForEach(LocalFallback.list(for: info).filter { $0.feature != .search }, id: \.title) { f in
                Text(f.note + " Add an API key in Settings > Models on your Mac.").font(.footnote).foregroundStyle(Theme.text3)
            }
        } header: { Text("Voice") } footer: {
            Text("Call from the Action button: Settings > Action Button > Shortcut or Controls > Call Boathouse. You can add it to Control Center too.")
        }
        .onChange(of: picked) { _, v in VoiceStore.picked = v }
        .onChange(of: onDevice) { _, v in VoiceStore.transcriber = v ? .apple : .live }
        .onChange(of: ackMs) { old, v in
            guard old != nil, let v else { return }
            Task { await state.attempt { _ = try await state.api?.patchSettings(["voiceAckMs": .number(Double(v))]) } }
        }
        .task {
            info = try? await state.api?.voiceInfo()
            if let s = try? await state.api?.settings() { ackMs = AutonomyModel.nearestAck(Int(s["voiceAckMs"]?.numberValue ?? Double(AutonomyModel.voiceAckDefault))) }
        }
    }
}

/// Theme thumbnails and accent swatches; saved on this device and on the server, so the Mac follows.
struct AppearanceSection: View {
    @Environment(AppState.self) private var state
    @AppStorage(Appearance.themeKey) private var theme = ThemeSync.auto
    @AppStorage(Appearance.accentKey) private var accent = "default"
    @AppStorage(PresencePref.key) private var presence = PresencePref.on
    @Environment(\.colorScheme) private var scheme

    private var shown: ThemeTokens { Appearance.resolved(dark: scheme == .dark) }
    private func swatch(_ id: String) -> Color {
        guard let a = ThemeCatalog.accent(id) else { return Color(hex: shown.accent) }
        return Color(hex: shown.dark ? a.dark : a.light)
    }
    private func save(_ changes: [String: JSONValue]) {
        Task { await state.attempt { _ = try await state.api?.patchSettings(changes) } }
    }

    var body: some View {
        Group {
        Section {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 84), spacing: 12)], spacing: 12) {
                ForEach(Appearance.themeIds, id: \.self) { id in
                    Button { theme = id; save(["theme": .string(ThemeSync.server(theme: id))]) } label: {
                        VStack(spacing: 8) {
                            ThemeThumb(id: id, accent: accent)
                                .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(theme == id ? Theme.accent : .clear, lineWidth: 2))
                            Text(Appearance.label(id)).font(.caption).fontWeight(theme == id ? .bold : .regular).foregroundStyle(Theme.text).lineLimit(1).minimumScaleFactor(0.7)
                        }
                    }.buttonStyle(.plain)
                }
            }.padding(.vertical, 4)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 34), spacing: 10)], spacing: 10) {
                ForEach(Appearance.accentIds, id: \.self) { a in
                    Button { accent = a; save(["accent": .string(a)]) } label: {
                        Circle().fill(swatch(a))
                            .frame(width: 26, height: 26)
                            .overlay(Circle().strokeBorder(Theme.text, lineWidth: accent == a ? 2 : 0).padding(-4))
                    }.buttonStyle(.plain).accessibilityLabel(a.capitalized)
                }
            }.padding(.vertical, 4)
        } header: { Text("Appearance") } footer: { Text("Shared with your Mac.") }
        Section { Toggle("Animated avatar", isOn: $presence) } footer: { Text("This phone only.") }
        }
        .onChange(of: theme) { _, _ in Appearance.refresh() }
        .onChange(of: accent) { _, _ in Appearance.refresh() }
    }
}

/// Mini window (sidebar + bubbles) in a theme's own palette and the chosen accent; Auto is split light / dark.
private struct ThemeThumb: View {
    let id: String
    let accent: String
    private func window(_ t: ThemeTokens) -> some View {
        let user = ThemeCatalog.accent(accent).map { Color(hex: t.dark ? $0.dark : $0.light) } ?? Color(hex: t.accent)
        return HStack(spacing: 0) {
            Color(hex: t.surface).frame(width: 14)
            VStack(alignment: .leading, spacing: 4) {
                Capsule().fill(Color(hex: t.border)).frame(width: 26, height: 6)
                Capsule().fill(user).frame(width: 20, height: 6).frame(maxWidth: .infinity, alignment: .trailing)
                Capsule().fill(Color(hex: t.border)).frame(width: 22, height: 6)
            }.padding(8).frame(maxWidth: .infinity, alignment: .leading)
        }.background(Color(hex: t.bg))
    }

    var body: some View {
        Group {
            if let t = ThemeCatalog.theme(id) { window(t) }
            else { window(ThemeCatalog.theme("light")!).overlay(window(ThemeCatalog.theme("dark")!).mask(HStack(spacing: 0) { Color.clear; Color.black })) }
        }
        .frame(height: 56).clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 0.5))
    }
}

private extension Color {
    init(hex v: UInt32) { self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255) }
}
