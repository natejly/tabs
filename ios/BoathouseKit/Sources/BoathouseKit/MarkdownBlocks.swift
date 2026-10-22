import Foundation

public enum MarkdownBlock: Equatable, Sendable {
    case paragraph(String)
    case code(language: String?, text: String)
}

/// Splits assistant text into paragraphs and fenced code. Paragraphs are separated by blank lines and rendered with
/// `AttributedString(markdown:, inlineOnlyPreservingWhitespace)` (the native parser drops fences). An unclosed fence
/// (text still streaming) runs to the end.
public enum MarkdownBlocks {
    public static func split(_ text: String) -> [MarkdownBlock] {
        var out: [MarkdownBlock] = []
        var para: [Substring] = []
        var code: [Substring] = []
        var lang: String?
        var inCode = false
        func flushPara() {
            let t = para.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { out.append(.paragraph(t)) }
            para = []
        }
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if inCode {
                if trimmed.hasPrefix("```") { out.append(.code(language: lang, text: code.joined(separator: "\n"))); code = []; inCode = false }
                else { code.append(line) }
            } else if trimmed.hasPrefix("```") {
                flushPara()
                let l = trimmed.dropFirst(3).trimmingCharacters(in: .whitespaces)
                lang = l.isEmpty ? nil : l
                inCode = true
            } else if trimmed.isEmpty {
                flushPara()
            } else {
                para.append(line)
            }
        }
        if inCode { out.append(.code(language: lang, text: code.joined(separator: "\n"))) }
        flushPara()
        return out
    }
}
