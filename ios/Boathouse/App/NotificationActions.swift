import BoathouseKit
import UIKit
import UserNotifications

/// Needs-you, done and daily-brief notifications (iOS-Notifications mockup), with Approve / Not now on the lock screen.
///
/// Payload contract (local notifications below and any remote push, `xcrun simctl push` included): `aps.category` is one of
/// `needs-you`, `needs-you-sensitive`, `done`, `brief`; `userInfo` carries `botId` and, for approvals, `approvalId`.
/// `LockScreenAnswer` decides, when posting and again when answering: a card the server does not list as `inline`, or a sensitive one, gets the
/// Approve action that opens the app, so Face ID happens in the approval sheet. The plain Approve needs the phone unlocked (`.authenticationRequired`). There is no APNs sender yet: the app posts these itself while its stream is still up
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

    @MainActor private static var detailsHidden: Bool { hideDetails && !UIApplication.shared.isProtectedDataAvailable }

    /// Ask once, at the first thing worth a notification (the badge prompt already asked for .badge). `secret` text is held back while the phone is locked.
    @MainActor static func post(id: String, category: String, title: String, body: String, botId: String, approvalId: String? = nil, secret: Bool = true) async {
        guard UIApplication.shared.applicationState != .active else { return }
        let m = UNMutableNotificationContent()
        m.title = title
        m.body = NotificationPrivacy.body(body, hideWhileLocked: secret, locked: detailsHidden)
        m.categoryIdentifier = category; m.sound = .default
        m.threadIdentifier = botId
        m.userInfo = ["botId": botId, "approvalId": approvalId ?? ""]
        let c = UNUserNotificationCenter.current()
        _ = try? await c.requestAuthorization(options: [.alert, .sound, .badge])
        try? await c.add(UNNotificationRequest(identifier: id, content: m, trigger: nil))
    }

    /// `pending` is the card's row in the server's list, read just before: without it Approve opens the app.
    @MainActor static func approvalNeeded(_ a: ApprovalBody, pending: PendingApproval?, botId: String, botName: String) async {
        let n = LockScreenAnswer.notice(a, pending: pending, detailsHidden: detailsHidden, nowMs: Date().timeIntervalSince1970 * 1000)
        await post(id: "approval-\(a.approvalId)", category: n.approveHere ? needsYou : needsYouSensitive, title: "\(botName) needs you", body: n.body, botId: botId, approvalId: a.approvalId)
    }
    /// An answer from a notification that did not go through: the owner is not looking at the app, so a toast would be missed.
    @MainActor static func notSent(_ why: String, waiting: Bool, approvalId: String, botId: String, botName: String) async {
        await post(id: "approval-\(approvalId)", category: waiting ? needsYouSensitive : done, title: waiting ? "Not sent. \(botName) still needs you" : "Your answer to \(botName) was not sent",
                   body: why, botId: botId, approvalId: approvalId, secret: false)
    }
    @MainActor static func finished(_ t: TaskEventBody, botId: String, botName: String) {
        Task { await post(id: "done-\(t.taskId)", category: done, title: "\(botName) is done", body: t.result ?? t.title, botId: botId) }
    }
    @MainActor static func dailyBrief(_ r: RoutineReportBody, botId: String, botName: String) {
        Task { await post(id: "brief-\(r.routineId)", category: brief, title: "Your day, from \(botName)", body: String(r.text.prefix(180)), botId: botId) }
    }
}

@MainActor
final class NotificationRouter: NSObject, UNUserNotificationCenterDelegate {
    weak var state: AppState?

    /// In the foreground the app already shows it; otherwise a banner.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions {
        await MainActor.run { UIApplication.shared.applicationState == .active ? [] : [.banner, .list, .sound] }
    }

    /// iOS may suspend the app as soon as `done` is called, so that waits for the answer.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let info = r.notification.request.content.userInfo
        let bot = info["botId"] as? String ?? "", approval = info["approvalId"] as? String ?? ""
        let action = r.actionIdentifier, sensitive = r.notification.request.content.categoryIdentifier == Notify.needsYouSensitive
        Task { @MainActor in
            await handle(action: action, botId: bot, approvalId: approval, sensitive: sensitive)
            done()
        }
    }

    private func handle(action: String, botId: String, approvalId: String, sensitive: Bool) async {
        guard let state else { return }
        switch action {
        case Notify.approve where !sensitive, Notify.deny:
            guard let fail = await answer(state, approvalId, action == Notify.approve ? .allowOnce : .deny) else { return }
            if UIApplication.shared.applicationState == .active { state.show(fail.why) }
            await Notify.notSent(fail.why, waiting: fail.waiting, approvalId: approvalId, botId: botId, botName: state.name(of: botId))
            if !botId.isEmpty { state.open(agentId: botId) }
        default:
            // Tap, or Approve on a sensitive card: land in the chat, where the approval sheet asks for Face ID.
            if !botId.isEmpty { state.open(agentId: botId) }
        }
    }

    /// The app may have been launched by the action: wait for the connection, re-read the pending list, answer the one named if the rule allows it.
    /// Nil when it went through; `waiting` is whether the card can still be answered.
    private func answer(_ state: AppState, _ approvalId: String, _ r: ApprovalResolution) async -> (why: String, waiting: Bool)? {
        let bg = BackgroundTask.begin("approval answer")
        defer { bg.end() }
        for _ in 0..<50 where state.api == nil { try? await Task.sleep(for: .milliseconds(100)) }
        guard await state.refreshApprovals(timeout: 10) else { return ("This phone could not reach your server.", true) }
        let row = state.pendingList.first { $0.approvalId == approvalId }
        switch LockScreenAnswer.decide(r, for: row, nowMs: Date().timeIntervalSince1970 * 1000) {
        case .gone: return ("It was already answered, or it expired.", false)
        case .needsApp: return ("Open the app to read all of it first.", true)
        case .send:
            guard let row, let why = await state.answerPending(row, r) else { return nil }
            return (why, state.pendingList.contains { $0.approvalId == approvalId })
        }
    }
}
