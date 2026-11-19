import Foundation

/// Text and selection (UTF-16, like UITextView) in and out of a formatting action.
public struct MDEdit: Equatable, Sendable {
    public var text: String
    public var sel: NSRange
    public init(text: String, sel: NSRange) { self.text = text; self.sel = sel }
}

/// The phone editor's formatting bar: the same transforms as the desktop's lib/mdShortcuts.ts. Each one toggles off when already applied.
public enum MarkdownFormat {
    public enum Action: Sendable { case bold, italic, code, link, bullet, quote, heading }

    public static func apply(_ a: Action, to e: MDEdit) -> MDEdit {
        switch a {
        case .bold: return wrap(e, "**")
        case .italic: return wrap(e, "_")
        case .code: return wrap(e, "`")
        case .link: return link(e)
        case .bullet: return bullet(e)
        case .quote: return quote(e)
        case .heading: return heading(e)
        }
    }

    static func len(_ s: String) -> Int { (s as NSString).length }

    static func wrap(_ e: MDEdit, _ m: String) -> MDEdit {
        let ns = e.text as NSString, s = e.sel, l = len(m)
        let sel = ns.substring(with: s)
        if s.location >= l, s.location + s.length + l <= ns.length,
           ns.substring(with: NSRange(location: s.location - l, length: l)) == m,
           ns.substring(with: NSRange(location: s.location + s.length, length: l)) == m {
            let r = NSRange(location: s.location - l, length: s.length + 2 * l)
            return MDEdit(text: ns.replacingCharacters(in: r, with: sel), sel: NSRange(location: s.location - l, length: s.length))
        }
        if s.length >= 2 * l, sel.hasPrefix(m), sel.hasSuffix(m) {
            let inner = (sel as NSString).substring(with: NSRange(location: l, length: s.length - 2 * l))
            return MDEdit(text: ns.replacingCharacters(in: s, with: inner), sel: NSRange(location: s.location, length: len(inner)))
        }
        return MDEdit(text: ns.replacingCharacters(in: s, with: m + sel + m), sel: NSRange(location: s.location + l, length: s.length))
    }

    static func link(_ e: MDEdit) -> MDEdit {
        let ns = e.text as NSString, s = e.sel
        let sel = ns.substring(with: s)
        if let r = sel.range(of: #"^\[([^\]]*)\]\([^)]*\)$"#, options: .regularExpression), r == sel.startIndex..<sel.endIndex {
            let label = String(sel.dropFirst().prefix { $0 != "]" })
            return MDEdit(text: ns.replacingCharacters(in: s, with: label), sel: NSRange(location: s.location, length: len(label)))
        }
        if sel.isEmpty { return MDEdit(text: ns.replacingCharacters(in: s, with: "[](url)"), sel: NSRange(location: s.location + 1, length: 0)) }
        return MDEdit(text: ns.replacingCharacters(in: s, with: "[\(sel)](url)"), sel: NSRange(location: s.location + s.length + 3, length: 3))
    }

    /// Rewrite every line the selection touches; the selection keeps its place.
    static func lines(_ e: MDEdit, _ f: ([String]) -> [String]) -> MDEdit {
        let ns = e.text as NSString
        var r = ns.lineRange(for: e.sel)
        if r.length > 0, ns.substring(with: NSRange(location: r.location + r.length - 1, length: 1)) == "\n" { r.length -= 1 }
        let old = ns.substring(with: r).components(separatedBy: "\n")
        let new = f(old)
        let out = new.joined(separator: "\n")
        let dFirst = len(new[0]) - len(old[0]), dAll = len(out) - r.length
        let from = max(r.location, e.sel.location + dFirst), to = e.sel.location + e.sel.length + dAll
        return MDEdit(text: ns.replacingCharacters(in: r, with: out), sel: NSRange(location: from, length: max(0, to - from)))
    }

    static func has(_ l: String, _ p: String) -> Bool { l.range(of: p, options: .regularExpression) != nil }
    static func blank(_ l: String) -> Bool { l.trimmingCharacters(in: .whitespaces).isEmpty }
    static func strip(_ l: String) -> String { l.replacingOccurrences(of: #"^(\s*)(?:[-*+]|\d+[.)])\s+"#, with: "$1", options: .regularExpression) }

    static func bullet(_ e: MDEdit) -> MDEdit {
        lines(e) { ls in
            let c = ls.filter { !blank($0) }
            if !c.isEmpty, c.allSatisfy({ has($0, #"^\s*[-*+]\s+"#) }) { return ls.map(strip) }
            return ls.map { blank($0) && ls.count > 1 ? $0 : strip($0).replacingOccurrences(of: #"^(\s*)"#, with: "$1- ", options: .regularExpression) }
        }
    }

    static func quote(_ e: MDEdit) -> MDEdit {
        lines(e) { ls in
            let c = ls.filter { !blank($0) }
            if !c.isEmpty, c.allSatisfy({ has($0, #"^\s*> ?"#) }) { return ls.map { $0.replacingOccurrences(of: #"^(\s*)> ?"#, with: "$1", options: .regularExpression) } }
            return ls.map { blank($0) && ls.count > 1 ? $0 : $0.replacingOccurrences(of: #"^(\s*)(?:> ?)?"#, with: "$1> ", options: .regularExpression) }
        }
    }

    /// `## ` on the selected lines, or off when they already have it.
    static func heading(_ e: MDEdit) -> MDEdit {
        lines(e) { ls in
            let c = ls.filter { !blank($0) }
            let same = !c.isEmpty && c.allSatisfy { $0.hasPrefix("## ") }
            return ls.map { l in
                let bare = l.replacingOccurrences(of: #"^#{1,6}\s+"#, with: "", options: .regularExpression)
                return same ? bare : (blank(l) && ls.count > 1 ? l : "## " + bare)
            }
        }
    }
}
