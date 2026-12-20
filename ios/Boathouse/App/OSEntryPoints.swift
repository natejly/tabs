import BoathouseKit
import ActivityKit
import UIKit

/// App icon quick actions: the delegate catches the action (cold or warm launch) and hands its link to `AppState.handle`.
@MainActor enum ShortcutRouter {
    static var handler: ((URL) -> Void)? { didSet { flush() } }
    static var pending: URL?
    static func fire(_ type: String) { pending = QuickAction.link(for: type); flush() }
    private static func flush() { if let u = pending, let h = handler { pending = nil; h(u) } }
}

final class ShortcutDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting c: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem { let t = item.type; Task { @MainActor in ShortcutRouter.fire(t) } }
        let cfg = UISceneConfiguration(name: nil, sessionRole: c.role)
        cfg.delegateClass = ShortcutSceneDelegate.self
        return cfg
    }
}

final class ShortcutSceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ ws: UIWindowScene, performActionFor item: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        let t = item.type
        Task { @MainActor in ShortcutRouter.fire(t) }
        completionHandler(true)
    }
}

/// Publishes the widget snapshot and drives the lock-screen Live Activity. The Live Activity is off by default ("liveActivity"
/// is a phone-only switch in Settings; widgets appear only when the owner adds them) and unverified until run on a signed device: App Groups and Live Activities need a paid team
/// for the group; the Live Activity is updated locally only while the app runs (no APNs push).
extension AppState {
    static let liveActivityKey = "liveActivity"

    func publishActivity() {
        let busy = agents.filter { $0.status != .idle }.count
        let snap = ActivitySnapshot.make(agents: agents, waiting: approvalBadge, todayUsd: todaySpend, budgetUsd: dailyBudget)
        SharedStore.appGroup().write(snap)
        Task { @MainActor in await LiveActivityController.shared.apply(snap, busy: busy, enabled: UserDefaults.standard.bool(forKey: Self.liveActivityKey)) }
    }

    /// Posts what the share extension left behind to the main Bot, once the app is back in front.
    func drainShares() async {
        let items = SharedStore.appGroup().drainShares()
        guard !items.isEmpty, let main = agents.first(where: { $0.isMain == true }) ?? agents.first else { return }
        for t in items { _ = await send(agentId: main.id, text: t, images: [], files: [], mode: .send) }
    }

    func refreshSpend() async {
        guard let api, let u = try? await api.usage(days: 1) else { return }
        todaySpend = u.today.total; dailyBudget = u.budget.dailyUsdTotal > 0 ? u.budget.dailyUsdTotal : nil
    }
}

@MainActor final class LiveActivityController {
    static let shared = LiveActivityController()
    private var current: Activity<AgentRunAttributes>?

    func apply(_ s: ActivitySnapshot, busy: Int, enabled: Bool) async {
        let st = AgentRunAttributes.ContentState(headline: s.headline, busy: busy, waiting: s.waiting)
        guard enabled, s.isBusy, ActivityAuthorizationInfo().areActivitiesEnabled else {
            if let c = current { await c.end(nil, dismissalPolicy: .immediate); current = nil }
            return
        }
        if let c = current { await c.update(ActivityContent(state: st, staleDate: nil)); return }
        current = try? Activity.request(attributes: AgentRunAttributes(), content: ActivityContent(state: st, staleDate: nil))
    }
}
