import Foundation

/// One server in a join link: its name, where it is, and the one-time pairing code made for this phone.
public struct JoinNode: Equatable, Sendable {
    public let name: String
    public let url: URL
    public let code: String
    public init(name: String, url: URL, code: String) { self.name = name; self.url = url; self.code = code }
}

/// `boathouse://join?v=1&n=<base64url(JSON [{name,url,code}])>`: one QR that pairs a phone with every node of the network.
public enum JoinLink {
    public static let maxNodes = 16
    public static let maxPayload = 8192

    /// The nodes in the link; nil for anything malformed, oversize, another version, or pointing at a host a code must not be sent to.
    public static func parse(_ url: URL) -> [JoinNode]? {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false), comps.scheme == "boathouse", comps.host == "join" else { return nil }
        let q = Dictionary((comps.queryItems ?? []).compactMap { i in i.value.map { (i.name, $0) } }, uniquingKeysWith: { a, _ in a })
        guard q["v"] == "1", let n = q["n"], !n.isEmpty, n.utf8.count <= maxPayload, let data = decode(n),
              let raw = try? JSONDecoder().decode([Raw].self, from: data), !raw.isEmpty, raw.count <= maxNodes else { return nil }
        var out: [JoinNode] = []
        for r in raw {
            guard let u = URL(string: r.url), allowed(u), r.code.count == 6 || r.code.count == 8, r.code.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
            out.append(JoinNode(name: String(r.name.prefix(40)).isEmpty ? (u.host ?? r.url) : String(r.name.prefix(40)), url: u, code: r.code))
        }
        return out
    }

    private struct Raw: Decodable { let name: String; let url: String; let code: String }

    private static func decode(_ s: String) -> Data? {
        guard s.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b.count % 4 != 0 { b += "=" }
        return Data(base64Encoded: b)
    }

    /// https anywhere; plain http only to a Tailscale address (100.64.0.0/10, *.ts.net) or this device.
    static func allowed(_ u: URL) -> Bool {
        guard let h = u.host?.lowercased(), !h.isEmpty else { return false }
        if u.scheme == "https" { return true }
        guard u.scheme == "http" else { return false }
        if h == "localhost" || h.hasSuffix(".ts.net") { return true }
        let p = h.split(separator: ".").compactMap { Int($0) }
        return p.count == 4 && h.split(separator: ".").count == 4 && p[0] == 100 && (64...127).contains(p[1]) && p.allSatisfy { (0...255).contains($0) }
    }
}
