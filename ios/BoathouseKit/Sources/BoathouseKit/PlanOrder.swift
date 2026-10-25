import Foundation

/// Port of desktop lib/todoDag.ts and lib/tasks.ts visibleTasks.
public struct PlanRow: Equatable, Sendable {
    public var id: String
    public var item: PlanItem
    public var state: String
}

public enum PlanOrder {
    public static func shown(_ t: PlanItem, _ todos: [PlanItem]) -> String {
        if t.state == "blocked", (t.reason ?? "").hasPrefix("waiting on") { return "waiting" }
        if let s = t.state { return s }
        if t.status != "pending" { return t.status }
        var by: [String: PlanItem] = [:]
        for (i, x) in todos.enumerated() { by[x.id ?? String(i + 1)] = x }
        let unmet = (t.dependsOn ?? []).filter { by[$0]?.status != "completed" }
        if unmet.isEmpty { return t.dependsOn != nil ? "ready" : "pending" }
        return unmet.contains { by[$0]?.status == "failed" || by[$0]?.status == "cancelled" } ? "failed" : "waiting"
    }

    /// Visible rows in dependency order (ties and cycles keep list order); completed split off; cancelled dropped.
    public static func order(_ todos: [PlanItem]) -> (open: [PlanRow], done: [PlanRow]) {
        let rows = todos.enumerated().map { PlanRow(id: $1.id ?? String($0 + 1), item: $1, state: shown($1, todos)) }
        let known = Set(rows.map(\.id))
        var placed = Set<String>(), out: [PlanRow] = [], left = rows
        while !left.isEmpty {
            let next = left.filter { r in (r.item.dependsOn ?? []).allSatisfy { !known.contains($0) || $0 == r.id || placed.contains($0) } }
            let take = next.isEmpty ? [left[0]] : next
            for r in take { out.append(r); placed.insert(r.id) }
            left.removeAll { placed.contains($0.id) }
        }
        let vis = out.filter { $0.item.status != "cancelled" }
        return (vis.filter { $0.state != "completed" }, vis.filter { $0.state == "completed" })
    }

    public static func visibleTasks(_ tasks: [TaskItem]) -> [TaskItem] { tasks.filter { $0.status != "cancelled" } }
}
