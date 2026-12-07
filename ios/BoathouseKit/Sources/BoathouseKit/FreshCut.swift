import Foundation

/// Start fresh clears the screen, not the transcript (desktop `afterFreshDivider` in lib/entries.ts and Chat.tsx).
/// The server appends a `notice {fresh: true}` divider; the chat shows only that divider onward until the owner reveals
/// the rest, and a newer divider hides again. Derived from the entries on every render, so a refetch, an older page,
/// the disk cache or a divider arriving over SSE from another device all land on the same cut.
public enum FreshCut {
    /// The newest fresh divider's seq, 0 when there is none.
    public static func dividerSeq(_ entries: [Entry]) -> Int {
        entries.last { if case .notice(let n) = $0.body { return n.fresh == true }; return false }?.seq ?? 0
    }

    /// What the chat shows. `revealed` is the divider seq the owner chose to look past (0 = none);
    /// it only counts for that divider, so a later Start fresh hides everything again.
    public static func visible(_ entries: [Entry], revealed: Int = 0) -> (entries: [Entry], hidden: Bool) {
        let seq = dividerSeq(entries)
        guard seq > 0, seq != revealed, let i = entries.firstIndex(where: { $0.seq >= seq }) else { return (entries, false) }
        return (Array(entries[i...]), i > 0)
    }

    /// Just cleared: a divider still in force and nothing shown after it. The phone keeps the chat fully blank then
    /// (no Show/Load earlier row, no "No messages yet"); the reveal row comes back once the new topic has a message.
    public static func blank(_ entries: [Entry], revealed: Int = 0) -> Bool {
        let seq = dividerSeq(entries)
        guard seq > 0, seq != revealed else { return false }
        return Visibility.feed(entries.filter { $0.seq > seq }).isEmpty
    }
}
