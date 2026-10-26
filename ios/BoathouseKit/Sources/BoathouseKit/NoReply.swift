import Foundation

/// Port of packages/protocol `noreply/noReply.ts`: the NO_REPLY sentinel must never reach the owner.
public enum NoReply {
    static let token = "NO_REPLY"
    private static let wrap = CharacterSet(charactersIn: "*_`\"'\u{201C}\u{201D}\u{2018}\u{2019}")
    private static let tail = CharacterSet(charactersIn: ".!?,;:")
    private static let wrapClass = #"*_`"'\x{201C}\x{201D}\x{2018}\x{2019}"#

    private static func isIn(_ c: Character, _ set: CharacterSet) -> Bool { c.unicodeScalars.allSatisfy(set.contains) }

    /// Upper-cased text without surrounding markdown/quotes or trailing punctuation.
    private static func core(_ text: String) -> String {
        let lead = wrap.union(.whitespacesAndNewlines)
        let trail = lead.union(tail)
        var s = Substring(text).drop(while: { isIn($0, lead) })
        while let l = s.last, isIn(l, trail) { s = s.dropLast() }
        return s.uppercased()
    }

    /// The whole text is just NO_REPLY (case, markdown and trailing punctuation ignored).
    public static func isNoReply(_ text: String) -> Bool { core(text) == token }

    private static func match(_ pattern: String, _ s: String) -> NSTextCheckingResult? {
        (try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]))?.firstMatch(in: s, range: NSRange(s.startIndex..., in: s))
    }

    /// Drop a trailing NO_REPLY token; "" when nothing else is left.
    public static func strip(_ text: String) -> String {
        if isNoReply(text) { return "" }
        guard let m = match(#"(^|\s)["# + wrapClass + #"]*NO_REPLY["# + wrapClass + #".!?,;:]*\s*$"#, text), let r = Range(m.range, in: text) else { return text }
        return String(text[..<r.lowerBound]).replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression)
    }

    /// Streaming: the part of `buffer` safe to show now. "" while it could still turn out to be NO_REPLY.
    public static func holdback(_ buffer: String) -> String {
        let c = core(buffer)
        if c.isEmpty || token.hasPrefix(c) { return "" }
        let s = strip(buffer)
        if let m = match(#"(^|\s)["# + wrapClass + #"]*([A-Za-z_]{3,})$"#, s), let whole = Range(m.range, in: s), let frag = Range(m.range(at: 2), in: s),
           token.hasPrefix(s[frag].uppercased()) {
            return String(s[..<whole.lowerBound]).replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression)
        }
        return s
    }
}
