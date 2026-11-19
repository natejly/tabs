import Foundation

public struct SSEEvent: Equatable, Sendable {
    public var event: String
    public var data: String
    public var id: String?
    public init(event: String, data: String, id: String? = nil) { self.event = event; self.data = data; self.id = id }
}

/// Incremental Server-Sent Events parser. Works on bytes, so CRLF is two terminator bytes (Swift `Character` would merge them)
/// and a chunk may end mid-line or mid-CRLF. Port of `SseParser` in packages/daemon/src/transport.ts.
public struct SSEParser {
    private var buf: [UInt8] = []
    private var event = ""
    private var data: [String] = []
    private var id: String?
    /// Last `id:` seen (the spec's last-event-id).
    public private(set) var lastEventId: String?

    public init() {}

    public mutating func feed(_ text: String) -> [SSEEvent] { feed(Data(text.utf8)) }

    public mutating func feed(_ chunk: Data) -> [SSEEvent] {
        buf.append(contentsOf: chunk)
        var out: [SSEEvent] = []
        var start = 0
        var i = 0
        while i < buf.count {
            let b = buf[i]
            guard b == 10 || b == 13 else { i += 1; continue }
            var next = i + 1
            if b == 13 {
                if next == buf.count { break } // maybe half of CRLF: wait for the next chunk
                if buf[next] == 10 { next += 1 }
            }
            handle(String(decoding: buf[start..<i], as: UTF8.self), &out)
            start = next
            i = next
        }
        buf.removeSubrange(0..<start)
        return out
    }

    private mutating func handle(_ line: String, _ out: inout [SSEEvent]) {
        if line.isEmpty {
            if !data.isEmpty { out.append(SSEEvent(event: event.isEmpty ? "message" : event, data: data.joined(separator: "\n"), id: id)) }
            event = ""; data = []; id = nil
            return
        }
        if line.hasPrefix(":") { return }
        let key: String, value: String
        if let colon = line.firstIndex(of: ":") {
            key = String(line[..<colon])
            var v = line[line.index(after: colon)...]
            if v.hasPrefix(" ") { v = v.dropFirst() }
            value = String(v)
        } else { key = line; value = "" }
        switch key {
        case "event": event = value
        case "data": data.append(value)
        case "id": id = value; lastEventId = value
        default: break
        }
    }
}

/// SSE callbacks each hop to the main actor. This runs them in arrival order so a late "thinking" cannot overwrite "idle".
public final class OrderedTasks: @unchecked Sendable {
    private var tail: Task<Void, Never>?
    private let lock = NSLock()
    public init() {}
    public func add(_ run: @escaping @MainActor () async -> Void) {
        lock.lock()
        let prev = tail
        tail = Task { @MainActor in
            _ = await prev?.result // a failed frame must not drop every frame after it
            await run()
        }
        lock.unlock()
    }
}
