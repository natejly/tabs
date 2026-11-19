import Foundation

public struct MarkdownListItem: Equatable, Sendable {
    public var marker: String
    public var text: String
    public var depth: Int
    public init(marker: String, text: String, depth: Int = 0) { self.marker = marker; self.text = text; self.depth = depth }
}

public enum MarkdownBlock: Equatable, Sendable {
    case paragraph(String)
    case code(language: String?, text: String)
    case heading(level: Int, text: String)
    case list([MarkdownListItem])
    case quote(String)
    case table(header: [String], rows: [[String]])
    case math(String)
    case rule
}

/// Splits assistant text into the GFM blocks the desktop renders (remark-gfm + remark-math). Inline syntax (bold,
/// italic, links, inline code) inside each block goes through `AttributedString(markdown:, inlineOnlyPreservingWhitespace)`.
/// An unclosed fence or `$$` (text still streaming) runs to the end.
public enum MarkdownBlocks {
    public static func split(_ text: String) -> [MarkdownBlock] {
        var out: [MarkdownBlock] = []
        var para: [String] = []
        var items: [MarkdownListItem] = []
        var quote: [String] = []
        var code: [Substring] = []
        var math: [Substring] = []
        var lang: String?
        var inCode = false, inMath = false
        func flush() {
            let t = para.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { out.append(.paragraph(t)) }
            para = []
            if !items.isEmpty { out.append(.list(items)); items = [] }
            if !quote.isEmpty { out.append(.quote(quote.joined(separator: "\n"))); quote = [] }
        }
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        var i = 0
        while i < lines.count {
            let line = lines[i]
            let t = line.trimmingCharacters(in: .whitespaces)
            defer { i += 1 }
            if inCode {
                if t.hasPrefix("```") { out.append(.code(language: lang, text: code.joined(separator: "\n"))); code = []; inCode = false } else { code.append(line) }
                continue
            }
            if inMath {
                if t.hasSuffix("$$") {
                    let rest = t.dropLast(2).trimmingCharacters(in: .whitespaces)
                    if !rest.isEmpty { math.append(Substring(rest)) }
                    out.append(.math(math.joined(separator: "\n"))); math = []; inMath = false
                } else { math.append(line) }
                continue
            }
            if t.hasPrefix("```") {
                flush()
                let l = t.dropFirst(3).trimmingCharacters(in: .whitespaces)
                lang = l.isEmpty ? nil : l
                inCode = true
                continue
            }
            if t.hasPrefix("$$") {
                flush()
                let rest = t.dropFirst(2)
                if rest.hasSuffix("$$"), rest.count >= 2 { out.append(.math(rest.dropLast(2).trimmingCharacters(in: .whitespaces))) }
                else { if !rest.trimmingCharacters(in: .whitespaces).isEmpty { math.append(Substring(rest)) }; inMath = true }
                continue
            }
            if t.isEmpty { flush(); continue }
            if let h = heading(t) { flush(); out.append(h); continue }
            if isRule(t) { flush(); out.append(.rule); continue }
            if t.hasPrefix(">") {
                if !para.isEmpty || !items.isEmpty { let q = quote; quote = []; flush(); quote = q }
                quote.append(String(t.dropFirst().drop { $0 == " " }))
                continue
            }
            if t.hasPrefix("|"), i + 1 < lines.count, isDivider(lines[i + 1].trimmingCharacters(in: .whitespaces)) {
                flush()
                let header = cells(t)
                var rows: [[String]] = []
                i += 2
                while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
                    var r = cells(lines[i].trimmingCharacters(in: .whitespaces))
                    if r.count < header.count { r += Array(repeating: "", count: header.count - r.count) }
                    rows.append(Array(r.prefix(header.count)))
                    i += 1
                }
                i -= 1
                out.append(.table(header: header, rows: rows))
                continue
            }
            if let item = listItem(line) {
                if !para.isEmpty || !quote.isEmpty { let keep = items; items = []; flush(); items = keep }
                items.append(item)
                continue
            }
            if !items.isEmpty, line.first == " " { items[items.count - 1].text += " " + t; continue } // continuation
            if !quote.isEmpty { quote.append(t); continue } // lazy continuation
            if !items.isEmpty { flush() }
            para.append(String(line))
        }
        if inCode { out.append(.code(language: lang, text: code.joined(separator: "\n"))) }
        if inMath { out.append(.math(math.joined(separator: "\n"))) }
        flush()
        return out
    }

    static func heading(_ t: String) -> MarkdownBlock? {
        let hashes = t.prefix { $0 == "#" }.count
        guard (1...6).contains(hashes), t.dropFirst(hashes).first == " " else { return nil }
        return .heading(level: hashes, text: t.dropFirst(hashes).trimmingCharacters(in: .whitespaces).replacingOccurrences(of: #"\s+#+$"#, with: "", options: .regularExpression))
    }

    static func isRule(_ t: String) -> Bool {
        let s = t.replacingOccurrences(of: " ", with: "")
        guard s.count >= 3, let c = s.first, "-*_".contains(c) else { return false }
        return s.allSatisfy { $0 == c }
    }

    static func isDivider(_ t: String) -> Bool {
        guard t.contains("-"), t.contains("|") || t.hasPrefix(":") || t.hasPrefix("-") else { return false }
        return t.allSatisfy { "|-: ".contains($0) }
    }

    static func cells(_ t: String) -> [String] {
        var s = Substring(t)
        if s.hasPrefix("|") { s = s.dropFirst() }
        if s.hasSuffix("|") { s = s.dropLast() }
        var out: [String] = [], cur = "", escaped = false
        for ch in s {
            if escaped { cur.append(ch); escaped = false; continue }
            if ch == "\\" { escaped = true; continue }
            if ch == "|" { out.append(cur.trimmingCharacters(in: .whitespaces)); cur = "" } else { cur.append(ch) }
        }
        out.append(cur.trimmingCharacters(in: .whitespaces))
        return out
    }

    static func listItem(_ line: Substring) -> MarkdownListItem? {
        let indent = line.prefix { $0 == " " || $0 == "\t" }.count
        let t = line.dropFirst(indent)
        let depth = min(indent / 2, 3)
        if let c = t.first, "-*+".contains(c), t.dropFirst().first == " " {
            var body = String(t.dropFirst(2))
            var marker = "•"
            if body.hasPrefix("[ ] ") { marker = "☐"; body.removeFirst(4) } else if body.lowercased().hasPrefix("[x] ") { marker = "☑"; body.removeFirst(4) }
            return MarkdownListItem(marker: marker, text: body, depth: depth)
        }
        let digits = t.prefix { $0.isNumber }
        if !digits.isEmpty, digits.count <= 9 {
            let rest = t.dropFirst(digits.count)
            if let d = rest.first, d == "." || d == ")", rest.dropFirst().first == " " {
                return MarkdownListItem(marker: "\(digits).", text: String(rest.dropFirst(2)), depth: depth)
            }
        }
        return nil
    }
}
