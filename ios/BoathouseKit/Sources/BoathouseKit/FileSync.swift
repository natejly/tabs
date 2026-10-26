import Foundation

/// Pure logic for "the Bot edited the file I have open" (port of decideRemote / resolveConflict / lineDiff in desktop `lib/editing.ts`).
public enum FileSync {
    public static let typingWindow: TimeInterval = 3
    public enum Decision: Equatable, Sendable { case ignore, reload, banner }

    /// ignore: not newer. reload: nothing of the owner's is at risk. banner: unsaved text, or typed within the last 3 s.
    public static func decideRemote(serverVersion: Int, baseVersion: Int, dirty: Bool, lastTypedAt: Date?, now: Date = Date()) -> Decision {
        if serverVersion <= baseVersion { return .ignore }
        return dirty || (lastTypedAt.map { now.timeIntervalSince($0) < typingWindow } ?? false) ? .banner : .reload
    }

    public struct Resolution: Equatable, Sendable { public var text: String; public var base: Int; public var save: Bool }
    /// Keep mine: our text stands, saved on top of their version. Take theirs: their text replaces ours and nothing is saved.
    public static func resolveConflict(keepMine: Bool, mine: String, theirs: String, theirVersion: Int) -> Resolution {
        keepMine ? Resolution(text: mine, base: theirVersion, save: mine != theirs) : Resolution(text: theirs, base: theirVersion, save: false)
    }

    public struct DiffLine: Equatable, Sendable { public enum Op: Sendable { case same, del, add }; public var op: Op; public var text: String }
    /// Line diff from `theirs` to `mine` (LCS): del = only in theirs, add = only in mine. Big inputs show a plain replace.
    public static func lineDiff(theirs: String, mine: String, cap: Int = 2000) -> [DiffLine] {
        let a = theirs.components(separatedBy: "\n"), b = mine.components(separatedBy: "\n")
        if a.count * b.count > cap * cap { return a.map { DiffLine(op: .del, text: $0) } + b.map { DiffLine(op: .add, text: $0) } }
        let w = b.count + 1
        var L = [UInt32](repeating: 0, count: (a.count + 1) * w)
        for i in stride(from: a.count - 1, through: 0, by: -1) { for j in stride(from: b.count - 1, through: 0, by: -1) {
            L[i * w + j] = a[i] == b[j] ? L[(i + 1) * w + j + 1] + 1 : max(L[(i + 1) * w + j], L[i * w + j + 1])
        } }
        var out: [DiffLine] = []
        var i = 0, j = 0
        while i < a.count || j < b.count {
            if i < a.count, j < b.count, a[i] == b[j] { out.append(DiffLine(op: .same, text: a[i])); i += 1; j += 1 }
            else if i < a.count, j == b.count || L[(i + 1) * w + j] >= L[i * w + j + 1] { out.append(DiffLine(op: .del, text: a[i])); i += 1 }
            else { out.append(DiffLine(op: .add, text: b[j])); j += 1 }
        }
        return out
    }
}

/// A `canvas` SSE push `{type:'updated', id, version}`: the item `id` has a newer version. `n` counts pushes so equal ones still fire onChange.
public struct CanvasPush: Equatable, Sendable, Decodable {
    public var type: String?; public var id: String; public var version: Int
    public var n = 0
    private enum CodingKeys: String, CodingKey { case type, id, version }
    public init(id: String = "", version: Int = 0, n: Int = 0) { type = "updated"; self.id = id; self.version = version; self.n = n }
    /// pushedFor in desktop `lib/fileview.ts`: this push means the open item `id` (showing `have`) should refetch.
    public func isFor(_ id: String, have: Int? = nil) -> Bool { type == "updated" && self.id == id && version != have }
}
