import Foundation

/// Pure parsing for the pairing form: pasted links and typed addresses.
public enum PairingInput {
    /// The first `boathouse://pair?...` link inside arbitrary text.
    public static func link(in text: String) -> (url: URL, code: String)? {
        for word in text.split(whereSeparator: \.isWhitespace) where word.lowercased().hasPrefix("boathouse://") {
            if let u = URL(string: String(word)), case .pair(let url, let code)? = DeepLink.parse(u) { return (url, code) }
        }
        return nil
    }

    /// The first `boathouse://join?...` link inside arbitrary text.
    public static func joinLink(in text: String) -> [JoinNode]? {
        for word in text.split(whereSeparator: \.isWhitespace) where word.lowercased().hasPrefix("boathouse://join") {
            if let u = URL(string: String(word)), let n = JoinLink.parse(u) { return n }
        }
        return nil
    }

    /// `my-mac.ts.net` -> `https://my-mac.ts.net`; nil unless http(s) with a host.
    public static func normalizeURL(_ raw: String) -> URL? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if !s.contains("://") { s = "https://" + s }
        guard let u = URL(string: s), u.scheme == "https" || u.scheme == "http", let h = u.host, !h.isEmpty else { return nil }
        return u
    }

    public static func digits(_ s: String) -> String { String(s.filter(\.isASCII).filter(\.isNumber).prefix(8)) }
}
