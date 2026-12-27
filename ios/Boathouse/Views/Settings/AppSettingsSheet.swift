import AVFoundation
import BoathouseKit
import SwiftUI

/// Home avatar: the whole Settings tree (every desktop page, plus "This phone") in a sheet.
struct AppSettingsSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsPagesView(open: { dismiss(); state.open($0) })
                .navigationDestination(for: NavDestination.self) { DestinationView(dest: $0) }
                .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
    }
}

/// This phone only: profile, Face ID, backend, devices, Stop everything.
struct ThisPhoneSettingsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var lock = true
    @AppStorage("owner-name") private var ownerName = ""
    @State private var confirmStop = false
    @State private var confirmUnpair = false
    @AppStorage(AppState.liveActivityKey) private var liveActivity = false
    @AppStorage(Notify.hideDetailsKey) private var hideDetails = true

    var body: some View {
        Form {
            Section { TextField("Your name", text: $ownerName) } header: { Text("Profile") } footer: { Text("Its initials show on the Home button. This phone only.") }

            Section {
                Toggle("Require Face ID", isOn: $lock).onChange(of: lock) { _, v in state.lockEnabled = v }
                Toggle("Hide notification details while locked", isOn: $hideDetails).onChange(of: hideDetails) { _, _ in Notify.registerCategories() }
            } footer: { Text("Face ID or your passcode is asked each time Tabs opens. While the phone is locked, notifications say only that something is waiting.") }

            Section {
                NavigationLink { ServersView() } label: { LabeledContent("Backend", value: state.serverName.isEmpty ? "-" : state.serverName) }
                NavigationLink { DevicesView() } label: { Text("Devices") }
                if let m = state.banner.message { Text(m).foregroundStyle(Theme.warn) } else { Text(state.isOwner ? "Connected · full control" : "Connected · limited access").foregroundStyle(Theme.ok) }
            }

            VoiceSettingsSection()

            Section {
                Toggle("Live Activity", isOn: $liveActivity).onChange(of: liveActivity) { _, _ in state.publishActivity() }
            } header: { Text("Lock screen") } footer: { Text("Unverified. One card per running Bot on the lock screen; it stays 15 minutes after the run ends. Updates while Tabs is open, or in the background if the server has Live Activity push set up. Widgets and the share sheet need a signed build with an App Group. This phone only.") }

            Section {
                NavigationLink { HomeWidgetsView() } label: { Text("Home Screen widgets") }
                NavigationLink { DiagnosticsView() } label: { Text("Diagnostics") }
            }

            Section {
                Button("Stop everything", role: .destructive) { confirmStop = true }
            } footer: { Text("Stops every Bot, denies pending approvals and pauses routines. Resume on \(state.serverName.isEmpty ? "the server" : state.serverName).") }

            Section {
                Button("Remove this backend", role: .destructive) { confirmUnpair = true }
            } footer: {
                if let e = state.creds?.expiresAt, state.creds?.token.isEmpty == false {
                    Text("Signed in · expires \(e.formatted(.relative(presentation: .named)))")
                }
            }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("This phone").navigationBarTitleDisplayMode(.inline)
        .onAppear { lock = state.lockEnabled }
        .confirmationDialog("Stop everything?", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop everything", role: .destructive) { Task { await state.stopAll(); dismiss() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("You can only resume on \(state.serverName.isEmpty ? "the server" : state.serverName).") }
        .confirmationDialog("Forget this server?", isPresented: $confirmUnpair, titleVisibility: .visible) {
            Button("Forget", role: .destructive) { dismiss(); state.unpair() }
            if let c = state.creds, state.unsentCount(for: c) > 0 {
                Button("Forget and discard \(state.unsentCount(for: c)) unsent", role: .destructive) { dismiss(); state.unpair(discardUnsent: true) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The token is removed from this phone and the server is asked to revoke it. Unsent messages are kept, and go out if you pair this server again.") }
    }
}

/// This phone's voice: which voice reads replies, how fast, and how long a pause ends your turn. The Mac sets the engine.
struct VoiceSettingsSection: View {
    @Environment(AppState.self) private var state
    @State private var info: VoiceInfo?
    @State private var picked = VoiceStore.picked
    @State private var wpm = Double(VoiceStore.wpm)
    @State private var pause = VoiceStore.pause

    var body: some View {
        Section {
            Picker("Voice", selection: $picked) {
                Text("System").tag("device:")
                ForEach(VoiceStore.deviceVoices, id: \.identifier) { v in Text(v.name).tag("device:\(v.identifier)") }
                ForEach(info?.openaiVoices ?? [], id: \.self) { v in Text(v).tag("openai:\(v)") }
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack { Text("Speed"); Spacer(); Text("\(Int(wpm)) words/min").font(.caption).foregroundStyle(Theme.text3).monospacedDigit() }
                Slider(value: $wpm, in: 120...220, step: 5) { Text("Voice speed") }
            }
            Picker("Pause before I finish", selection: $pause) {
                ForEach(TalkMachine.pauses, id: \.self) { Text("\($0.formatted())s").tag($0) }
            }
            Toggle("Push to talk", isOn: Binding(get: { VoiceStore.pushToTalk }, set: { VoiceStore.pushToTalk = $0 }))
            LabeledContent("Dictation on your Mac", value: VoicePick.engine(info))
        } header: { Text("Voice") } footer: {
            Text("Call from the Action button: Settings > Action Button > Shortcut or Controls > Call Tabs. You can add it to Control Center too. Spoken replies in an OpenAI voice need an OpenAI key on your Mac; without one the phone's own voice reads them.")
        }
        .onChange(of: picked) { _, v in VoiceStore.picked = v }
        .onChange(of: wpm) { _, v in VoiceStore.wpm = Int(v) }
        .onChange(of: pause) { _, v in VoiceStore.pause = v }
        .task { info = try? await state.api?.voiceInfo() }
    }
}

/// Theme thumbnails and accent swatches; saved on this device and on the server, so the Mac follows.
struct AppearanceSection: View {
    @Environment(AppState.self) private var state
    @AppStorage(Appearance.themeKey) private var theme = ThemeSync.fallback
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
                                .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(ThemeCatalog.current(theme) == id ? Theme.accent : .clear, lineWidth: 2))
                            Text(Appearance.label(id)).font(.caption).fontWeight(ThemeCatalog.current(theme) == id ? .bold : .regular).foregroundStyle(Theme.text).lineLimit(1).minimumScaleFactor(0.7)
                        }
                    }.buttonStyle(.plain)
                        .accessibilityAddTraits(ThemeCatalog.current(theme) == id ? .isSelected : [])
                }
            }.padding(.vertical, 4)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: Metrics.tap), spacing: Metrics.tight)], spacing: Metrics.tight) {
                ForEach(Appearance.accentIds, id: \.self) { a in
                    Button { accent = a; save(["accent": .string(a)]) } label: {
                        Circle().fill(swatch(a))
                            .frame(width: 26, height: 26)
                            .overlay(Circle().strokeBorder(Theme.text, lineWidth: accent == a ? 2 : 0).padding(-4))
                            .tapTarget()
                    }.buttonStyle(.plain).accessibilityLabel(a.capitalized)
                        .accessibilityAddTraits(accent == a ? .isSelected : [])
                }
            }.padding(.vertical, 4)
        } header: { Text("Appearance") } footer: { Text("Shared with every device on this backend.") }
        Section { Toggle("Animated avatar", isOn: $presence) } footer: { Text("This phone only.") }
        }
        .onChange(of: theme) { _, _ in Appearance.refresh() }
        .onChange(of: accent) { _, _ in Appearance.refresh() }
    }
}

/// Mini window (sidebar + bubbles) in a theme's own palette and the chosen accent.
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
        window(ThemeCatalog.theme(id) ?? ThemeCatalog.theme("dark")!)
        .frame(height: 56).clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 0.5))
    }
}

private extension Color {
    init(hex v: UInt32) { self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255) }
}
