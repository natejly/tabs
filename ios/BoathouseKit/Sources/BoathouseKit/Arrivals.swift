import Foundation

/// Which assistant replies play the chat entrance (desktop lib/arrive.ts). Each transcript load (`load`, a count; nil before the first)
/// is a baseline, so opening or reloading a chat never animates what it fetched. After that, a reply that newly shows as finished
/// text enters once. Entries older than the baseline's newest (Load earlier prepends them) never count.
public struct Arrivals {
    private var known: Set<String>?
    private var load: Int?
    private var floor: Double = 0
    public private(set) var entering: Set<String> = []

    public init() {}

    public mutating func note(_ entries: [Entry], load: Int?) {
        guard let load else { return }
        let done = entries.filter { if case .assistantText(let m) = $0.body { return m.streaming != true }; return false }
        guard let k = known, self.load == load else {
            known = Set(done.map(\.entryId))
            floor = entries.map(\.createdAt).max() ?? 0
            self.load = load
            return
        }
        var next = k
        for e in done where !k.contains(e.entryId) {
            next.insert(e.entryId)
            if e.createdAt >= floor { entering.insert(e.entryId) }
        }
        if next.count != k.count { known = next }
    }
}
