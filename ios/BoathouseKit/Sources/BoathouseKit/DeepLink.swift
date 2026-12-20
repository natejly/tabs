import Foundation

public enum DeepLink: Equatable, Sendable {
    case chat(agentId: String, entryId: String?)
    case screen(agentId: String)
    /// `boathouse://talk[/<agentId>]`: a hands-free call (Siri, the Action button, Control Center). No id rings the main Bot.
    case talk(agentId: String?)
    /// An old `boathouse://inbox/...` push link: the Inbox is gone, so it opens the main Bot's chat.
    case mainChat
    /// `boathouse://new`: the New Bot sheet (the app icon quick action).
    case newBot
    /// `boathouse://widget-press?id=&el=&idx=`: a Home Screen widget button that messages its Bot or runs its routine.
    case widgetPress(id: String, element: Int, index: Int?)
    case pair(url: URL, code: String)
    /// `boathouse://join?v=1&n=...`: pair with every node in the link; the first is the one scanned from.
    case join(nodes: [JoinNode])

    /// `boathouse://chat/<agentId>?entry=<id>`, `boathouse://pair?url=<https url>&code=<code>`, and the https `/open?agent=&entry=` fallback.
    public static func parse(_ url: URL) -> DeepLink? {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let q = Dictionary((comps.queryItems ?? []).compactMap { i in i.value.map { (i.name, $0) } }, uniquingKeysWith: { a, _ in a })
        if comps.scheme == "https" || comps.scheme == "http" {
            guard comps.path == "/open", let agent = q["agent"], !agent.isEmpty else { return nil }
            return .chat(agentId: agent, entryId: q["entry"].flatMap { $0.isEmpty ? nil : $0 })
        }
        guard comps.scheme == "boathouse" else { return nil }
        switch comps.host {
        case "chat":
            let id = comps.path.split(separator: "/").first.map(String.init) ?? ""
            guard !id.isEmpty else { return nil }
            return .chat(agentId: id, entryId: q["entry"].flatMap { $0.isEmpty ? nil : $0 })
        case "screen":
            let id = comps.path.split(separator: "/").first.map(String.init) ?? ""
            guard !id.isEmpty else { return nil }
            return .screen(agentId: id)
        case "talk":
            let id = comps.path.split(separator: "/").first.map(String.init) ?? ""
            return .talk(agentId: id.isEmpty ? nil : id)
        case "inbox":
            return .mainChat
        case "new":
            return .newBot
        case "widget-press":
            return HomeWidgetLink.parse(url).map { .widgetPress(id: $0.id, element: $0.element, index: $0.index) }
        case "pair":
            guard let raw = q["url"], let u = URL(string: raw), PairingInput.isAllowed(u), let code = q["code"], !code.isEmpty else { return nil }
            return .pair(url: u, code: code)
        case "join":
            return JoinLink.parse(url).map { .join(nodes: $0) }
        default:
            return nil
        }
    }

    /// A notice or card `href` like `chat/<agentId>?entry=<entryId>`.
    public static func parse(href: String) -> DeepLink? { URL(string: "boathouse://" + href).flatMap(parse) }
}
