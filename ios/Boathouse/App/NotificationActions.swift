import BoathouseKit
import UIKit
import UserNotifications

/// Needs-you, done and daily-brief notifications (iOS-Notifications mockup), with Approve / Not now on the lock screen.
///
/// Payload contract (local notifications below and any remote push, `xcrun simctl push` included): `aps.category` is one of
/// `needs-you`, `needs-you-sensitive`, `done`, `brief`; `userInfo` carries `botId` and, for approvals, `approvalId`.
/// A sensitive approval (`ApprovalSensitivity`) gets the Approve action that opens the app, so Face ID happens in the approval sheet;
/// it is never approved from the lock screen. The plain Approve needs the phone unlocked (`.authenticationRequired`). There is no APNs sender yet: the app posts these itself while its stream is still up
/// after backgrounding, and the handlers here work unchanged once a push service sends the same payloads.
enum Notify {
    static let needsYou = "needs-you", needsYouSensitive = "needs-you-sensitive", done = "done", brief = "brief"
    static let approve = "approve", deny = "deny"
    /// Setting (Settings > Require Face ID section): while the phone is locked a notification says only that something is waiting. On by default.
    static let hideDetailsKey = "hideNotificationDetails"
    static var hideDetails: Bool { UserDefaults.standard.object(forKey: hideDetailsKey) as? Bool ?? true }
    @MainActor private static let router = NotificationRouter()

    @MainActor static func install(_ state: AppState) {
        router.state = state
        UNUserNotificationCenter.current().delegate = router
        registerCategories()
    }

    /// The placeholder the system shows when previews are hidden goes on every category, and only while the setting is on (call again when it changes).
    static func registerCategories() {
        let ph = hideDetails ? NotificationPrivacy.placeholder : ""
        let no = UNNotificationAction(identifier: deny, title: "Not now", options: [])
        func cat(_ id: String, _ actions: [UNNotificationAction]) -> UNNotificationCategory {
            UNNotificationCategory(identifier: id, actions: actions, intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: ph, options: [])
        }
        UNUserNotificationCenter.current().setNotificationCategories([
            cat(needsYou, [UNNotificationAction(identifier: approve, title: "Approve", options: [.authenticationRequired]), no]),
            cat(needsYouSensitive, [UNNotificationAction(identifier: approve, title: "Approve", options: [.foreground]), no]),
            cat(done, []), cat(brief, []),
        ])
    }

    /// Ask once, at the first thing worth a notification (the badge prompt already asked for .badge).
    static func post(id: String, category: String, title: String, body: String, botId: String, approvalId: String? = nil) {
        guard UIApplication.shared.applicationState != .active else { return }
        let shown = NotificationPrivacy.body(body, hideWhileLocked: hideDetails, locked: !UIApplication.shared.isProtectedDataAvailable)
        Task {
            let c = UNUserNotificationCenter.current()
            _ = try? await c.requestAuthorization(options: [.alert, .sound, .badge])
            let m = UNMutableNotificationContent()
            m.title = title
            m.body = shown
            m.categoryIdentifier = category; m.sound = .default
            m.threadIdentifier = botId
            m.userInfo = ["botId": botId, "approvalId": approvalId ?? ""]
            try? await c.add(UNNotificationRequest(identifier: id, content: m, trigger: nil))
        }
    }

    @MainActor static func approvalNeeded(_ a: ApprovalBody, botId: String, botName: String) {
        let cat = ApprovalSensitivity.isSensitive(a) ? needsYouSensitive : needsYou
        post(id: "approval-\(a.approvalId)", category: cat, title: "\(botName) needs you", body: a.presentation?.title ?? a.title, botId: botId, approvalId: a.approvalId)
    }
    @MainActor static func finished(_ t: TaskEventBody, botId: String, botName: String) {
        post(id: "done-\(t.taskId)", category: done, title: "\(botName) is done", body: t.result ?? t.title, botId: botId)
    }
    @MainActor static func dailyBrief(_ r: RoutineReportBody, botId: String, botName: String) {
        post(id: "brief-\(r.routineId)", category: brief, title: "Your day, from \(botName)", body: String(r.text.prefix(180)), botId: botId)
    }
}

@MainActor
final class NotificationRouter: NSObject, UNUserNotificationCenterDelegate {
    weak var state: AppState?

    /// In the foreground the app already shows it; otherwise a banner.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions {
        await MainActor.run { UIApplication.shared.applicationState == .active ? [] : [.banner, .list, .sound] }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let info = r.notification.request.content.userInfo
        let bot = info["botId"] as? String ?? "", approval = info["approvalId"] as? String ?? ""
        let action = r.actionIdentifier, sensitive = r.notification.request.content.categoryIdentifier == Notify.needsYouSensitive
        await MainActor.run { Task { await handle(action: action, botId: bot, approvalId: approval, sensitive: sensitive) } }
    }

    private func handle(action: String, botId: String, approvalId: String, sensitive: Bool) async {
        guard let state else { return }
        switch action {
        case Notify.approve where !sensitive, Notify.deny:
            guard await answer(state, approvalId, botId, action == Notify.approve ? .allowOnce : .deny) else { if !botId.isEmpty { state.open(agentId: botId) }; return }
        default:
            // Tap, or Approve on a sensitive card: land in the chat, where the approval sheet asks for Face ID.
            if !botId.isEmpty { state.open(agentId: botId) }
        }
    }

    /// The app may have been launched by the action: wait for the connection, re-read the pending list, resolve the one named.
    private func answer(_ state: AppState, _ approvalId: String, _ botId: String, _ r: ApprovalResolution) async -> Bool {
        for _ in 0..<50 where state.api == nil { try? await Task.sleep(for: .milliseconds(100)) }
        await state.refreshApprovals()
        guard let p = state.pendingList.first(where: { $0.approvalId == approvalId }) else { return false }
        return await state.resolvePending(p, r)
    }
}
