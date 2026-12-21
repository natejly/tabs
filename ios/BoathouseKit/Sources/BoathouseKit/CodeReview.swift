import Foundation

// Diff and file review for a coding session on the phone (P05b): read-only views of what the session changed, and inline comments
// that go back to the session as one message. Routes are the desktop tab's own (routes.sessions /diff, routes.checkpoints, viewroutes /files).

public struct CodeDiffFile: Decodable, Equatable, Identifiable, Sendable {
    public var path: String
    public var status: String
    public var binary: Bool?
    public var patch: String?
    public var error: String?
    public var id: String { path }
}
public struct CodeDiffRes: Decodable, Sendable { public var base: String?; public var files: [CodeDiffFile] }
public struct CodeCommit: Decodable, Equatable, Identifiable, Sendable { public var sha: String; public var at: String?; public var subject: String; public var id: String { sha } }
public struct CodeCommitsRes: Decodable, Sendable { public var commits: [CodeCommit] }
public struct CodeTurn: Decodable, Equatable, Identifiable, Sendable { public var turn: Int; public var id: Int { turn } }
public struct CodeTurnsRes: Decodable, Sendable { public var turns: [CodeTurn]; public var none: String? }
public struct CodeFileEntry: Decodable, Equatable, Identifiable, Sendable {
    public var name: String
    public var path: String
    public var kind: String
    public var size: Int?
    public var blocked: Bool?
    public var id: String { path }
    public var isDir: Bool { kind == "dir" }
}
public struct CodeDirRes: Decodable, Sendable { public var path: String; public var entries: [CodeFileEntry]; public var truncated: Bool? }
public struct CodeFilePreview: Decodable, Sendable { public var path: String; public var size: Int; public var binary: Bool; public var truncated: Bool; public var text: String }

/// The written review guide (remote-devices-33): a model's reading order and checks for the session's changes. Only the narrative is read here; the measured facts stay on the Mac.
public struct CodeGuideNarrative: Decodable, Equatable, Sendable {
    public var summary: String
    public var order: [String]
    public var checks: [String]
    public var model: String
    public var costUsd: Double?
}
public struct CodeGuideRes: Decodable, Sendable { public var narrative: CodeGuideNarrative? }

/// Which changes the review shows.
public enum DiffScope: Equatable, Hashable, Sendable {
    case session, commit(String), turn(Int)
}

/// One line of a unified patch with its line number in the new file (nil on removed lines and headers).
public struct PatchLine: Equatable, Identifiable, Sendable {
    public enum Kind: Equatable, Sendable { case header, hunk, add, del, context }
    public var id: Int
    public var kind: Kind
    public var text: String
    public var newLine: Int?
    /// Only lines of the new or old file can carry a comment.
    public var commentable: Bool { kind == .add || kind == .del || kind == .context }
}

public struct InlineComment: Equatable, Identifiable, Sendable {
    public var id = UUID()
    public var path: String
    public var line: PatchLine
    public var text: String
    public init(path: String, line: PatchLine, text: String) { self.path = path; self.line = line; self.text = text }
}

public enum CodeReview {
    /// Split a unified patch into lines, numbering the new-file side from each `@@ -a,b +c,d @@` header.
    public static func parse(_ patch: String) -> [PatchLine] {
        var out: [PatchLine] = [], n = 0, inHunk = false
        for (i, raw) in patch.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
            let l = String(raw)
            if l.hasPrefix("@@") {
                inHunk = true
                if let r = l.range(of: #"\+(\d+)"#, options: .regularExpression) { n = Int(l[r].dropFirst()) ?? 1 }
                out.append(PatchLine(id: i, kind: .hunk, text: l, newLine: nil))
            } else if !inHunk {
                out.append(PatchLine(id: i, kind: .header, text: l, newLine: nil))
            } else if l.hasPrefix("+") {
                out.append(PatchLine(id: i, kind: .add, text: l, newLine: n)); n += 1
            } else if l.hasPrefix("-") {
                out.append(PatchLine(id: i, kind: .del, text: l, newLine: nil))
            } else if l.hasPrefix("\\") {
                out.append(PatchLine(id: i, kind: .header, text: l, newLine: nil))
            } else if l.isEmpty && i == patch.split(separator: "\n", omittingEmptySubsequences: false).count - 1 {
                continue // the trailing newline
            } else {
                out.append(PatchLine(id: i, kind: .context, text: l, newLine: n)); n += 1
            }
        }
        return out
    }

    /// The one message the comments go back as: file, line, the quoted code, then the owner's words.
    public static func message(_ comments: [InlineComment]) -> String {
        var s = "Review comments on your changes:\n"
        for c in comments {
            let at = c.line.newLine.map { "line \($0)" } ?? "a removed line"
            s += "\n- \(c.path), \(at): `\(c.line.text.dropFirst().trimmingCharacters(in: .whitespaces))`\n  \(c.text)"
        }
        return s
    }
}

public extension BoathouseAPI {
    private func seg(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? s }
    func codeDiff(_ id: String, scope: DiffScope) async throws -> CodeDiffRes {
        let b = "/api/claude-code/sessions/\(seg(id))"
        switch scope {
        case .session: return try await call("GET", "\(b)/diff")
        case .commit(let sha): return try await call("GET", "\(b)/diff/commit/\(seg(sha))")
        case .turn(let n): return try await call("GET", "\(b)/diff/turn/\(n)")
        }
    }
    /// The guide already written for this state of the session, if any. Calls no model.
    func codeGuide(_ id: String) async throws -> CodeGuideNarrative? { (try await call("GET", "/api/claude-code/sessions/\(seg(id))/review", as: CodeGuideRes.self)).narrative }
    /// Press of "Write guide": one model call on the Mac, recorded in its usage. The Mac refuses (403) unless "Let a paired phone review code" is on.
    func codeWriteGuide(_ id: String) async throws -> CodeGuideNarrative? { (try await call("POST", "/api/claude-code/sessions/\(seg(id))/review/guide", body: Empty(), timeout: 180, as: CodeGuideRes.self)).narrative }
    func codeCommits(_ id: String) async throws -> [CodeCommit] { (try await call("GET", "/api/claude-code/sessions/\(seg(id))/commits", as: CodeCommitsRes.self)).commits }
    func codeTurns(_ id: String) async throws -> CodeTurnsRes { try await call("GET", "/api/claude-code/sessions/\(seg(id))/checkpoints") }
    func codeDir(_ id: String, path: String) async throws -> CodeDirRes { try await call("GET", "/api/claude-code/sessions/\(seg(id))/files", query: ["path": path]) }
    func codeFile(_ id: String, path: String) async throws -> CodeFilePreview { try await call("GET", "/api/claude-code/sessions/\(seg(id))/file", query: ["path": path]) }
}
