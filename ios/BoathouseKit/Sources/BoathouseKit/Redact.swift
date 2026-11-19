import Foundation

/// Sink scrub for logs, shown errors and persisted error text. Mirrors `redact()` in packages/protocol/src/redact.ts; parity-tested via clients/browser-extension/redact.fixtures.json.
public enum Redact {
    public static let hidden = "[secret hidden]"
    public static let hiddenId = "[request id hidden]"

    private static let whole: [NSRegularExpression] = [
        #"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}"#,
        #"(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}"#,
        #"AKIA[0-9A-Z]{16}"#,
        #"gh[pousr]_[A-Za-z0-9]{30,}"#,
        #"github_pat_[A-Za-z0-9_]{20,}"#,
        #"xox[abprse]-[A-Za-z0-9-]{10,}"#,
        #"xapp-[A-Za-z0-9-]{10,}"#,
        #"npm_[A-Za-z0-9]{30,}"#,
        #"AIza[0-9A-Za-z_-]{35}"#,
        #"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"#,
        #"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"#,
        #"fw_[A-Za-z0-9]{20,}"#,
        #"GOCSPX-[A-Za-z0-9_-]{20,}"#,
        #"gsk_[A-Za-z0-9]{20,}"#,
        #"xai-[A-Za-z0-9]{20,}"#,
        #"fc-[A-Za-z0-9]{20,}"#,
    ].map { try! NSRegularExpression(pattern: $0) }

    private static func re(_ p: String, ci: Bool = false) -> NSRegularExpression {
        try! NSRegularExpression(pattern: p, options: ci ? [.caseInsensitive] : [])
    }
    // (pattern, template) applied in order after `whole`.
    private static let rules: [(NSRegularExpression, String)] = [
        (re(#"(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}"#), "$1\(hidden)"),
        (re(#"\b([a-z][a-z0-9+.-]{0,19}://)[^\s/:@]+:[^\s/@]+@"#, ci: true), "$1\(hidden)@"),
        (re(#"([?&](?:key|k|token|access_token|api_key|apikey|sig|signature|code|client_secret)=)[^&\s"'#]{6,}"#, ci: true), "$1\(hidden)"),
        (re(#"\b((?:aws_)?secret_access_key["']?\s*[:=]\s*["']?)[A-Za-z0-9/+=]{40}"#, ci: true), "$1\(hidden)"),
        (re(#"\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?)(?!\d+(?:\s|$))[^\s"']{8,}"#, ci: true), "$1\(hidden)"),
        (re(#"(?<![A-Za-z0-9_.-])/(?:Users|home)/(?!Shared(?:[/\s"']|$))[^/\s"']+"#), "~"),
        (re(#"(?:x-)?request[-_ ]?id["']?\s*[:=]\s*["']?[^\s"',;]+"#, ci: true), hiddenId),
        (re(#"\breq_[A-Za-z0-9]{8,}"#), hiddenId),
    ]

    public static func redact(_ s: String) -> String {
        var out = s
        for r in whole { out = sub(r, out, hidden) }
        for (r, t) in rules { out = sub(r, out, t) }
        return out
    }

    private static func sub(_ r: NSRegularExpression, _ s: String, _ t: String) -> String {
        r.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: t)
    }
}
