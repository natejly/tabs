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
    /// `boathouse://connect/<plugin>`: the Reconnect link a notice or push carries. Opens the server's Settings.
    case connect(pluginId: String)
    /// `boathouse://code/<agentId>/<sessionId>` (the `tabs` command) or `boathouse://thread/...` (a copied session link). Opens that Bot's coding view.
    case code(agentId: String, sessionId: String)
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
        switch comps.host?.lowercased() {
        case "chat":
            let id = Self.segments(comps).first ?? ""
            guard !id.isEmpty else { return nil }
            return .chat(agentId: id, entryId: q["entry"].flatMap { $0.isEmpty ? nil : $0 })
        case "screen":
            let id = Self.segments(comps).first ?? ""
            guard !id.isEmpty else { return nil }
            return .screen(agentId: id)
        case "talk":
            let id = Self.segments(comps).first ?? ""
            return .talk(agentId: id.isEmpty ? nil : id)
        case "inbox":
            return .mainChat
        case "new":
            return .newBot
        case "widget-press":
            return HomeWidgetLink.parse(url).map { .widgetPress(id: $0.id, element: $0.element, index: $0.index) }
        case "connect":
            guard let id = Self.segments(comps).first, Self.segments(comps).count == 1 else { return nil }
            return .connect(pluginId: id)
        case "code", "thread": // `thread` is what the desktop's Copy link writes
            let seg = Self.segments(comps)
            guard seg.count == 2 else { return nil }
            return .code(agentId: seg[0], sessionId: seg[1])
        case "pair":
            guard let raw = q["url"], let u = URL(string: raw), PairingInput.isAllowed(u), let code = q["code"], !code.isEmpty else { return nil }
            return .pair(url: u, code: code)
        case "join":
            return JoinLink.parse(url).map { .join(nodes: $0) }
        default:
            return nil
        }
    }

    /// The non-empty path segments, percent-decoded (`mcp%3Aacme/` is `["mcp:acme"]`).
    /// Split before decoding, so `a%2Fb` stays one segment.
    private static func segments(_ c: URLComponents) -> [String] { c.percentEncodedPath.split(separator: "/").compactMap { String($0).removingPercentEncoding } }

    /// What the owner is asked before a link pairs this phone: the servers it would pair with, as host names. Nil for every other link.
    public var pairingTargets: [(name: String?, host: String)]? {
        switch self {
        case .pair(let u, _): return [(nil, Self.hostLabel(u))]
        case .join(let nodes): return nodes.map { n in let p = Self.plain(n.name); return (p.isEmpty ? nil : p, Self.hostLabel(n.url)) }
        default: return nil
        }
    }
    /// Attacker text shown first in the alert: no line breaks, no bidi or other control characters.
    static func plain(_ s: String) -> String {
        String(String.UnicodeScalarView(s.unicodeScalars.filter { ![.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory) }))
    }
    private static func hostLabel(_ u: URL) -> String { (u.host ?? u.absoluteString) + (u.port.map { ":\($0)" } ?? "") }

    /// A notice or card `href` like `chat/<agentId>?entry=<entryId>`.
    public static func parse(href: String) -> DeepLink? { URL(string: "boathouse://" + href).flatMap(parse) }
}
