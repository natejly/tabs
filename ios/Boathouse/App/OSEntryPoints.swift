import BoathouseKit
import ActivityKit
import UIKit
import WidgetKit

/// App icon quick actions: the delegate catches the action (cold or warm launch) and hands its link to `AppState.handle`.
@MainActor enum ShortcutRouter {
    static var handler: ((URL) -> Void)? { didSet { flush() } }
    static var pending: URL?
    static func fire(_ type: String, _ agentId: String?) { pending = QuickAction.link(for: type, agentId: agentId); flush() }
    private static func flush() { if let u = pending, let h = handler { pending = nil; h(u) } }
}

private func fire(_ item: UIApplicationShortcutItem) {
    let t = item.type, id = item.userInfo?["agentId"] as? String
    Task { @MainActor in ShortcutRouter.fire(t, id) }
}

final class ShortcutDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting c: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem { fire(item) }
        let cfg = UISceneConfiguration(name: nil, sessionRole: c.role)
        cfg.delegateClass = ShortcutSceneDelegate.self
        return cfg
    }
}

final class ShortcutSceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ ws: UIWindowScene, performActionFor item: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        fire(item)
        completionHandler(true)
    }
}

/// Publishes the widget snapshot and drives the lock-screen Live Activity. The Live Activity is off by default ("liveActivity"
/// is a phone-only switch in Settings; widgets appear only when the owner adds them) and unverified until run on a signed device: App Groups and Live Activities need a paid team
/// for the group; the Live Activity is updated locally only while the app runs (no APNs push).
extension AppState {
    static let liveActivityKey = "liveActivity"

    func publishActivity() {
        let snap = ActivitySnapshot.make(agents: agents, waiting: approvalBadge, todayUsd: todaySpend, budgetUsd: dailyBudget, approvalBots: approvalBotIds, plans: planUsage)
        SharedStore.appGroup().write(snap)
        WidgetCenter.shared.reloadAllTimelines() // widgets refresh whenever the app has fresh numbers (T3: when the app opens)
        publishShortcuts()
        let on = UserDefaults.standard.bool(forKey: Self.liveActivityKey)
        let api = self.api
        Task { @MainActor in await LiveActivityController.shared.apply(snap, enabled: on, upload: { id, tok in try? await api?.putLiveActivityToken(agentId: id, token: tok) }) }
    }

    /// Long-press the icon: New Bot (static), then the three Bots used most recently.
    func publishShortcuts() {
        UIApplication.shared.shortcutItems = QuickAction.recent(agents).map {
            UIApplicationShortcutItem(type: QuickAction.chatType, localizedTitle: $0.name, localizedSubtitle: nil, icon: UIApplicationShortcutIcon(type: .message), userInfo: ["agentId": $0.id as NSString])
        }
    }

    /// Posts what the share extension left behind to the main Bot, once the app is back in front.
    func drainShares() async {
        guard !locked else { return }  // shared text waits in the app group until the unlock
        let items = SharedStore.appGroup().drainShares()
        guard !items.isEmpty, let main = agents.first(where: { $0.isMain == true }) ?? agents.first else { return }
        for t in items { _ = await send(agentId: main.id, text: t, images: [], files: [], mode: .send) }
    }

    func refreshSpend() async {
        guard let api, let u = try? await api.usage(days: 1) else { return }
        todaySpend = u.today.total; dailyBudget = u.budget.dailyUsdTotal > 0 ? u.budget.dailyUsdTotal : nil
        if let l = try? await api.usageLimits() { planUsage = PlanUsage.make(from: l) } // a server without limits just leaves the widget on spend
    }
}

/// One lock-screen activity per running Bot. A finished run turns completed/failed and stays 15 minutes; unfinished work goes stale after 10.
/// Unverified on a signed device. With the server's Live Activity push on, the activity's push token is handed over so Apple push can update it while the app sleeps.
@MainActor final class LiveActivityController {
    static let shared = LiveActivityController()
    static let finishedStay: TimeInterval = 15 * 60
    private var current: [String: Activity<AgentRunAttributes>] = [:]
    private var tokens: [String: Task<Void, Never>] = [:]

    func apply(_ s: ActivitySnapshot, enabled: Bool, upload: @escaping (String, String) async -> Void) async {
        guard enabled, ActivityAuthorizationInfo().areActivitiesEnabled else { await endAll(); return }
        let now = Date()
        // Apple push needs the aps-environment entitlement, which only a paid-team build carries; without it the request would fail and no activity would start.
        let push = LiveActivityPush.enabled(infoValue: Bundle.main.object(forInfoDictionaryKey: "BoathouseLiveActivityPush"))
        for r in s.runs {
            let st = AgentRunAttributes.ContentState(name: r.name, phase: r.phase, headline: r.phase.label)
            let content = ActivityContent(state: st, staleDate: now.addingTimeInterval(ActivitySnapshot.staleAfter))
            if let a = current[r.id] { await a.update(content); continue }
            guard let a = try? Activity.request(attributes: AgentRunAttributes(agentId: r.id), content: content, pushType: push ? .token : nil) else { continue }
            current[r.id] = a
            guard push else { continue }
            tokens[r.id] = Task { for await d in a.pushTokenUpdates { await upload(r.id, d.map { String(format: "%02x", $0) }.joined()) } }
        }
        let live = Set(s.runs.map(\.id))
        for (id, a) in current where !live.contains(id) {
            let ok = a.content.state.phase.isBusy
            // the run ended while the app watched: it reads as done (a failure arrives by server push), and goes after 15 minutes
            let st = AgentRunAttributes.ContentState(name: a.content.state.name, phase: ok ? .completed : a.content.state.phase, headline: ok ? AgentPhase.completed.label : a.content.state.headline)
            await a.end(ActivityContent(state: st, staleDate: nil), dismissalPolicy: .after(now.addingTimeInterval(Self.finishedStay)))
            current[id] = nil; tokens[id]?.cancel(); tokens[id] = nil
        }
    }

    private func endAll() async {
        for (id, a) in current { await a.end(nil, dismissalPolicy: .immediate); tokens[id]?.cancel() }
        current = [:]; tokens = [:]
    }
}
