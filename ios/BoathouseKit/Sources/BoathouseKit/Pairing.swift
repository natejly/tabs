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

    /// 100.64.0.0/10 (Tailscale), exactly four plain decimal numbers. A leading zero ("100.064.0.1", read as octal by the system resolver),
    /// a sign or any other spelling is refused: those can name a different machine than they look like.
    public static func isTailnetIPv4(_ host: String) -> Bool {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        var p: [Int] = []
        for s in parts {
            guard !s.isEmpty, s.count <= 3, s.allSatisfy({ $0.isASCII && $0.isNumber }), s == "0" || !s.hasPrefix("0"), let n = Int(s), n <= 255 else { return false }
            p.append(n)
        }
        return p[0] == 100 && p[1] >= 64 && p[1] <= 127
    }
    static func isLoopback(_ host: String) -> Bool { host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "[::1]" }

    /// The pairing rule (same as the desktop's `isPairableUrl`): https anywhere, plain http only to this device, a Tailscale address or a `*.ts.net` name.
    /// App Transport Security stays on except local networking and `ts.net` (it cannot except an IP range), so plain http to a raw tailnet IP passes this
    /// rule but the system still refuses it; `problem` says so.
    public static func isAllowed(_ u: URL) -> Bool {
        guard let h = u.host?.lowercased(), !h.isEmpty else { return false }
        let scheme = u.scheme?.lowercased()
        if scheme == "https" { return true }
        guard scheme == "http" else { return false }
        return isLoopback(h) || isTailnetIPv4(h) || h == "ts.net" || h.hasSuffix(".ts.net")
    }

    /// `my-mac.ts.net` -> `https://my-mac.ts.net`; `100.99.2.50:4000` (a tailnet IP, or any host with a port) -> `http://...` (there is no certificate for those).
    /// nil unless http(s) to an allowed host.
    public static func normalizeURL(_ raw: String) -> URL? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if !s.contains("://") {
            let authority = s.prefix { $0 != "/" && $0 != "?" && $0 != "#" }
            let hostPart = authority.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
            let plain = isTailnetIPv4(String(hostPart[0])) || (hostPart.count > 1 && !hostPart[0].isEmpty && !authority.hasPrefix("["))
            s = (plain ? "http://" : "https://") + s
        }
        guard let u = URL(string: s), u.scheme == "https" || u.scheme == "http", let h = u.host, !h.isEmpty, isAllowed(u) else { return nil }
        return u
    }

    public static let rawIPNote = "iOS blocks plain http to a raw Tailscale IP. Use the https .ts.net name (run `tailscale serve` on the computer)."

    /// A usable address that the system will still refuse: plain http to a raw tailnet IP (nil = no warning).
    public static func warning(_ raw: String) -> String? {
        guard let u = normalizeURL(raw), u.scheme == "http", let h = u.host, isTailnetIPv4(h) else { return nil }
        return rawIPNote
    }

    /// Why an address can't be used, in plain words (nil = fine).
    public static func problem(_ raw: String) -> String? {
        if normalizeURL(raw) != nil { return nil }
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let u = URL(string: t.contains("://") ? t : "http://" + t), u.scheme == "http", u.host?.isEmpty == false {
            return "Plain http is only allowed to a Tailscale address (100.64.x.x to 100.127.x.x or a .ts.net name). Use https for anything else."
        }
        return "That address does not look right."
    }

    public static func digits(_ s: String) -> String { String(s.filter(\.isASCII).filter(\.isNumber).prefix(8)) }
}
