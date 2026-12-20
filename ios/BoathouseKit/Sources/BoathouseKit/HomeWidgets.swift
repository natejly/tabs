import Foundation

/// Agent-made Home Screen widgets (preview, off unless the owner turns the server plugin on). The server stores them
/// (`/api/home-widgets`); the app mirrors them into the App Group so the widget extension can draw them without a network call.
/// A widget never runs code: this is the fixed vocabulary the extension knows. Unverified on a signed device.
public struct HomeWidgetAction: Codable, Equatable, Sendable {
    public var type: String          // url | prompt | runTask
    public var url: String?
    public var text: String?
    public var taskId: String?
}

public struct HomeWidgetItem: Codable, Equatable, Sendable {
    public var text: String
    public var detail: String?
    public var done: Bool?
}

public struct HomeWidgetElement: Codable, Equatable, Sendable {
    public var type: String          // text | gauge | list | row | button | counter; others are skipped by the renderer
    public var text: String?
    public var style: String?
    public var tone: String?
    public var label: String?
    public var value: Double?
    public var valueText: String?
    public var step: Int?
    public var toggleable: Bool?
    public var action: HomeWidgetAction?
    public var items: [HomeWidgetItem]?
    public var row: [HomeWidgetElement]?

    enum CodingKeys: String, CodingKey { case type, text, style, tone, label, value, valueText, step, toggleable, action, items }
    public init(type: String) { self.type = type }
    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        type = try c.decode(String.self, forKey: .type)
        text = try? c.decode(String.self, forKey: .text); style = try? c.decode(String.self, forKey: .style); tone = try? c.decode(String.self, forKey: .tone)
        label = try? c.decode(String.self, forKey: .label); value = try? c.decode(Double.self, forKey: .value); valueText = try? c.decode(String.self, forKey: .valueText)
        step = try? c.decode(Int.self, forKey: .step); toggleable = try? c.decode(Bool.self, forKey: .toggleable); action = try? c.decode(HomeWidgetAction.self, forKey: .action)
        if type == "row" { row = try? c.decode([HomeWidgetElement].self, forKey: .items) } else { items = try? c.decode([HomeWidgetItem].self, forKey: .items) }
    }
    public func encode(to e: Encoder) throws {
        var c = e.container(keyedBy: CodingKeys.self)
        try c.encode(type, forKey: .type)
        try c.encodeIfPresent(text, forKey: .text); try c.encodeIfPresent(style, forKey: .style); try c.encodeIfPresent(tone, forKey: .tone)
        try c.encodeIfPresent(label, forKey: .label); try c.encodeIfPresent(value, forKey: .value); try c.encodeIfPresent(valueText, forKey: .valueText)
        try c.encodeIfPresent(step, forKey: .step); try c.encodeIfPresent(toggleable, forKey: .toggleable); try c.encodeIfPresent(action, forKey: .action)
        if type == "row" { try c.encodeIfPresent(row, forKey: .items) } else { try c.encodeIfPresent(items, forKey: .items) }
    }
}

public struct HomeWidget: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var elements: [HomeWidgetElement]
    public var updatedAt: Double
    /// The Bot that made it; tapping the widget opens that chat.
    public var agentId: String?
}

/// Taps made on the Home Screen, as absolute values (what `POST /api/home-widgets/:id/edits` takes).
public struct HomeWidgetEdits: Codable, Equatable, Sendable {
    public struct Item: Codable, Equatable, Sendable { public var element: Int; public var item: Int; public var text: String; public var done: Bool }
    public struct Counter: Codable, Equatable, Sendable { public var element: Int; public var label: String; public var value: Int }
    public var items: [Item] = []
    public var counters: [Counter] = []
    public var isEmpty: Bool { items.isEmpty && counters.isEmpty }
    public init() {}
}

/// The widgets and the not-yet-synced taps, in the App Group. Without the capability every call is a no-op.
public struct HomeWidgetStore: Sendable {
    public let directory: URL?
    public init(directory: URL?) { self.directory = directory }
    public static func appGroup() -> HomeWidgetStore { HomeWidgetStore(directory: SharedStore.appGroup().directory) }
    private var widgetsURL: URL? { directory?.appendingPathComponent("home-widgets.json") }
    private var editsURL: URL? { directory?.appendingPathComponent("home-widget-edits.json") }
    private func load<T: Decodable>(_ u: URL?, _ t: T.Type) -> T? { u.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
    private func save<T: Encodable>(_ v: T, _ u: URL?) { if let u, let d = try? JSONEncoder().encode(v) { try? d.write(to: u, options: .atomic) } }

    public func widgets() -> [HomeWidget] { load(widgetsURL, [HomeWidget].self) ?? [] }
    public func widget(_ id: String) -> HomeWidget? { widgets().first { $0.id == id } }
    public func pendingEdits() -> [String: HomeWidgetEdits] { load(editsURL, [String: HomeWidgetEdits].self) ?? [:] }
    public func clearEdits(_ ids: [String]) { var p = pendingEdits(); for i in ids { p[i] = nil }; save(p, editsURL) }

    /// The server's list replaces the mirror, except a widget the phone has unsynced taps on keeps them applied (the next sync sends them).
    public func replace(with list: [HomeWidget]) {
        let pending = pendingEdits()
        save(list.map { w in pending[w.id].map { Self.apply($0, to: w) } ?? w }, widgetsURL)
    }

    public static func apply(_ e: HomeWidgetEdits, to w: HomeWidget) -> HomeWidget {
        var w = w
        for t in e.items where t.element < w.elements.count {
            guard var items = w.elements[t.element].items, t.item < items.count, items[t.item].text == t.text else { continue }
            items[t.item].done = t.done; w.elements[t.element].items = items
        }
        for t in e.counters where t.element < w.elements.count && w.elements[t.element].label == t.label { w.elements[t.element].value = Double(t.value) }
        return w
    }

    /// A tick or counter tap on the Home Screen: applied to the mirror now, queued for the server.
    public func toggle(widget id: String, element: Int, item: Int) {
        guard var w = widget(id), element < w.elements.count, let items = w.elements[element].items, item < items.count else { return }
        let done = !(items[item].done ?? false)
        record(id, HomeWidgetEdits.Item(element: element, item: item, text: items[item].text, done: done)) { $0.items.append($1) }
        w.elements[element].items?[item].done = done
        store(w)
    }
    public func bump(widget id: String, element: Int, by delta: Int) {
        guard var w = widget(id), element < w.elements.count, w.elements[element].type == "counter", let label = w.elements[element].label else { return }
        let next = Int(w.elements[element].value ?? 0) + delta * (w.elements[element].step ?? 1)
        record(id, HomeWidgetEdits.Counter(element: element, label: label, value: next)) { $0.counters.append($1) }
        w.elements[element].value = Double(next)
        store(w)
    }
    private func record<V>(_ id: String, _ v: V, _ add: (inout HomeWidgetEdits, V) -> Void) { var p = pendingEdits(); var e = p[id] ?? HomeWidgetEdits(); add(&e, v); p[id] = e; save(p, editsURL) }
    private func store(_ w: HomeWidget) { var all = widgets(); if let i = all.firstIndex(where: { $0.id == w.id }) { all[i] = w; save(all, widgetsURL) } }
}

public enum HomeWidgetLink {
    /// `boathouse://widget-press?id=&el=&idx=`: a button that needs the app (message the Bot, run a routine).
    public static func press(widget: String, element: Int, index: Int?) -> URL? {
        var c = URLComponents(); c.scheme = "boathouse"; c.host = "widget-press"
        c.queryItems = [URLQueryItem(name: "id", value: widget), URLQueryItem(name: "el", value: String(element))] + (index.map { [URLQueryItem(name: "idx", value: String($0))] } ?? [])
        return c.url
    }
    public static func parse(_ url: URL) -> (id: String, element: Int, index: Int?)? {
        guard url.scheme == "boathouse", url.host == "widget-press", let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let q = Dictionary((c.queryItems ?? []).compactMap { i in i.value.map { (i.name, $0) } }, uniquingKeysWith: { a, _ in a })
        guard let id = q["id"], let el = q["el"].flatMap(Int.init) else { return nil }
        return (id, el, q["idx"].flatMap(Int.init))
    }
}
