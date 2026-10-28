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

                AppearanceSection()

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

/// Theme thumbnails and accent swatches; stored on this device only.
struct AppearanceSection: View {
    @AppStorage(Appearance.themeKey) private var theme = Appearance.Mode.auto.rawValue
    @AppStorage(Appearance.accentKey) private var accent = Appearance.Accent.default.rawValue

    var body: some View {
        Section {
            HStack(spacing: 8) {
                ForEach(Appearance.Mode.allCases, id: \.self) { m in
                    Button { theme = m.rawValue } label: {
                        VStack(spacing: 8) {
                            ThemeThumb(mode: m)
                                .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(theme == m.rawValue ? Theme.accent : .clear, lineWidth: 2))
                            Text(m.label).font(.caption).fontWeight(theme == m.rawValue ? .bold : .regular).foregroundStyle(Theme.text)
                        }
                    }.buttonStyle(.plain)
                }
            }
            HStack(spacing: 12) {
                ForEach(Appearance.Accent.allCases, id: \.self) { a in
                    Button { accent = a.rawValue } label: {
                        Circle().fill(a.pair.map { Color(hex: $0.1) } ?? Theme.accent)
                            .frame(width: 26, height: 26)
                            .overlay(Circle().strokeBorder(Theme.text, lineWidth: accent == a.rawValue ? 2 : 0).padding(-4))
                            .overlay { if a == .default { Image(systemName: "sparkle").font(.caption2).foregroundStyle(Theme.accentFg) } }
                    }.buttonStyle(.plain).accessibilityLabel(a.rawValue.capitalized)
                }
            }.padding(.vertical, 4)
        } header: { Text("Appearance") } footer: { Text("Applies to this device only.") }
        .onChange(of: theme) { _, _ in Appearance.refresh() }
        .onChange(of: accent) { _, _ in Appearance.refresh() }
    }
}

/// Mini window (sidebar + bubbles) in a theme's own palette; Auto is split light / dark.
private struct ThemeThumb: View {
    let mode: Appearance.Mode
    private struct P { let bg, side, bubble, user: Color }
    private static let light = P(bg: Color(hex: 0xffffff), side: Color(hex: 0xf6f7f8), bubble: Color(hex: 0xe3e5e8), user: Color(hex: 0x3a55c8))
    private static let dark = P(bg: Color(hex: 0x0e0f11), side: Color(hex: 0x15171a), bubble: Color(hex: 0x25282d), user: Color(hex: 0x7c93f0))
    private static let cream = P(bg: Color(hex: 0xfaf6ee), side: Color(hex: 0xf3ede0), bubble: Color(hex: 0xe4dccb), user: Color(hex: 0xa8501f))

    private func window(_ p: P) -> some View {
        HStack(spacing: 0) {
            p.side.frame(width: 14)
            VStack(alignment: .leading, spacing: 4) {
                Capsule().fill(p.bubble).frame(width: 26, height: 6)
                Capsule().fill(p.user).frame(width: 20, height: 6).frame(maxWidth: .infinity, alignment: .trailing)
                Capsule().fill(p.bubble).frame(width: 22, height: 6)
            }.padding(8).frame(maxWidth: .infinity, alignment: .leading)
        }.background(p.bg)
    }

    var body: some View {
        Group {
            switch mode {
            case .light: window(Self.light)
            case .dark: window(Self.dark)
            case .cream: window(Self.cream)
            case .auto: window(Self.light).overlay(window(Self.dark).mask(HStack(spacing: 0) { Color.clear; Color.black }))
            }
        }
        .frame(height: 54).clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 0.5))
    }
}

private extension Color {
    init(hex v: UInt32) { self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255) }
}
