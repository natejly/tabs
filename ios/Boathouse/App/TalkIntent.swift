import AppIntents
import BoathouseKit

/// Siri Shortcut. Opens the app into hands-free talk. The phrase is "Talk to Boathouse".
struct TalkIntent: AppIntent {
    static var title: LocalizedStringResource = "Talk to Boathouse"
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult {
        await MainActor.run { NotificationCenter.default.post(name: .boathouseTalk, object: nil) }
        return .result()
    }
}

struct BoathouseShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: TalkIntent(), phrases: ["Talk to \(.applicationName)"], shortTitle: "Talk", systemImageName: "waveform")
    }
}

extension Notification.Name { static let boathouseTalk = Notification.Name("boathouseTalk") }
