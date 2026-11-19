import AppIntents

/// "Call Boathouse": Action button, Siri, Shortcuts, Control Center. Opens the app into a live call with the main Bot.
/// Compiled into the app and the BoathouseControls extension, so it must not import BoathouseKit.
struct TalkIntent: AppIntent {
    static var title: LocalizedStringResource = "Call Boathouse"
    static var description = IntentDescription("Start a live voice call with your main Bot.")
    static var openAppWhenRun = true
    /// Never runs from the lock screen without Face ID or the passcode.
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    /// Set before the notification so a cold launch (observer not registered yet) still sees the request.
    @MainActor static var pending = false

    func perform() async throws -> some IntentResult {
        await MainActor.run { TalkIntent.pending = true; NotificationCenter.default.post(name: .boathouseTalk, object: nil) }
        return .result()
    }
}

struct BoathouseShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: TalkIntent(), phrases: ["Call \(.applicationName)", "Talk to \(.applicationName)"], shortTitle: "Call", systemImageName: "phone.fill")
    }
}

extension Notification.Name { static let boathouseTalk = Notification.Name("boathouseTalk") }
