import Foundation

public struct RailModel: Equatable, Sendable {
    public struct CrewTile: Equatable, Sendable { public var crew: Crew; public var homeMembers: [String] }
    public var pinned: [String]
    public var crews: [CrewTile]
    public var recent: [String]
    public var bench: [String]
}

/// Port of `railModel` in desktop lib/rail.ts (without layout normalisation): Pinned, Crews, Recent, Bench.
public enum Rail {
    public static let benchDays = 30.0

    public static func model(agents: [Agent], crewsState st: CrewsState, keep: String? = nil, unread: Set<String> = [], nowMs: Double) -> RailModel {
        let bots = Dictionary(agents.filter { $0.isMain != true }.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let pinned = st.layout.pins.filter { id in bots[id].map { $0.archived != true || id == keep } ?? false }
        let pinSet = Set(pinned)
        let crewIds = Set(st.crews.map(\.id))
        let tiles: [RailModel.CrewTile] = st.layout.order.compactMap { id in
            guard let crew = st.crews.first(where: { $0.id == id }) else { return nil }
            return .init(crew: crew, homeMembers: (st.layout.members[id] ?? []).filter { bots[$0]?.archived != true })
        }
        func last(_ a: Agent) -> Double { max(a.lastActiveAt ?? 0, a.createdAt ?? 0) }
        let loose = bots.values.filter { !pinSet.contains($0.id) && !($0.homeCrewId.map(crewIds.contains) ?? false) }
        var recent: [Agent] = [], bench: [Agent] = []
        for a in loose {
            if a.archived == true { bench.append(a) }
            else if a.hidden == true && a.id != keep { continue }
            else if a.id == keep || a.status == .waiting || a.markedUnread == true || unread.contains(a.id) || nowMs - last(a) <= benchDays * 86_400_000 { recent.append(a) }
            else { bench.append(a) }
        }
        let manual = Dictionary(st.layout.order.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        recent.sort { x, y in
            switch (manual[x.id], manual[y.id]) {
            case let (mx?, my?): return mx < my
            case (_?, nil): return true
            case (nil, _?): return false
            default: return last(x) > last(y)
            }
        }
        bench.sort { x, y in
            if (x.archived == true) != (y.archived == true) { return y.archived == true }
            return last(x) > last(y)
        }
        return RailModel(pinned: pinned, crews: tiles, recent: recent.map(\.id), bench: bench.map(\.id))
    }

    /// Bots the list doesn't show: hidden (except the open one) and archived (iOS has no Bench). Hidden first.
    public static func unlisted(agents: [Agent], keep: String? = nil) -> [Agent] {
        let l = agents.filter { $0.isMain != true && $0.kind == "bot" && ($0.archived == true || ($0.hidden == true && $0.id != keep)) }
        return l.filter { $0.archived != true } + l.filter { $0.archived == true }
    }
}

public extension Array where Element == Agent {
    /// The Bot a bare "call Boathouse" rings: the main agent, else the first one.
    var callTarget: Agent? { first { $0.isMain == true && $0.archived != true } ?? first { $0.archived != true } }
}
