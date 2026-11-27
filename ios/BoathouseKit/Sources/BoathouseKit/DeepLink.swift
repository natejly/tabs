import Foundation

public enum DeepLink: Equatable, Sendable {
    case chat(agentId: String, entryId: String?)
    case screen(agentId: String)
    case talk(agentId: String?)
    case inbox(String)
    case pair(url: URL, code: String)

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
            let id = comps.path.split(separator: "/").first.map(String.init) ?? ""
            guard !id.isEmpty else { return nil }
            return .inbox(id)
        case "pair":
            guard let raw = q["url"], let u = URL(string: raw), u.scheme == "https" || u.scheme == "http", let code = q["code"], !code.isEmpty else { return nil }
            return .pair(url: u, code: code)
        default:
            return nil
        }
    }

    /// An inbox `href` like `chat/<agentId>?entry=<entryId>`.
    public static func parse(href: String) -> DeepLink? { URL(string: "boathouse://" + href).flatMap(parse) }
}
