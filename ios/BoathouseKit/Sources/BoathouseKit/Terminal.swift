import Foundation

/// A coding CLI session (Claude Code) running in a pty/tmux on the Mac. Same list the desktop terminal view reads.
public struct CodingTerminal: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var agentId: String
    public var cli: String
    public var title: String
    public var startedAt: Double
    public var live: Bool
    /// False for headless sessions: watch only.
    public var interactive: Bool
    public init(id: String, agentId: String, cli: String, title: String, startedAt: Double, live: Bool, interactive: Bool) {
        self.id = id; self.agentId = agentId; self.cli = cli; self.title = title; self.startedAt = startedAt; self.live = live; self.interactive = interactive
    }
    public var label: String { "\(cli) · \(title)" }
    /// Keystrokes only reach a live session that has a real pty.
    public var canType: Bool { live && interactive }
}

/// One page of scrollback: `GET /api/coding/terminals/:id/term?after=`.
public struct TermPage: Codable, Equatable, Sendable {
    public var text: String
    public var next: Int
    public var reset: Bool
    public init(text: String, next: Int, reset: Bool) { self.text = text; self.next = next; self.reset = reset }
}

/// The scrollback cursor. A reset page (scrollback trimmed, server restarted) clears the screen and starts over.
public struct TermCursor: Equatable, Sendable {
    public private(set) var after = 0
    public init() {}
    /// What to draw for this page.
    public mutating func apply(_ page: TermPage) -> (reset: Bool, text: String) {
        after = page.next
        return (page.reset, page.text)
    }
    /// Full pages mean more is waiting; keep reading before sleeping.
    public static func more(_ page: TermPage, pageSize: Int = 32 * 1024) -> Bool { page.text.utf16.count >= pageSize }
}

/// The accessory key row. Bytes are what xterm would send; the server turns them into tmux keys.
public enum TermKey: String, CaseIterable, Sendable {
    case esc, tab, shiftTab, ctrlC, left, up, down, right
    public var bytes: String {
        switch self {
        case .esc: return "\u{1b}"
        case .tab: return "\t"
        case .shiftTab: return "\u{1b}[Z"
        case .ctrlC: return "\u{03}"
        case .up: return "\u{1b}[A"
        case .down: return "\u{1b}[B"
        case .right: return "\u{1b}[C"
        case .left: return "\u{1b}[D"
        }
    }
    public var title: String {
        switch self {
        case .esc: return "Esc"
        case .tab: return "Tab"
        case .shiftTab: return "⇧Tab"
        case .ctrlC: return "^C"
        case .left: return "←"
        case .up: return "↑"
        case .down: return "↓"
        case .right: return "→"
        }
    }
    public var accessibility: String {
        switch self {
        case .esc: return "Escape"
        case .tab: return "Tab"
        case .shiftTab: return "Shift Tab"
        case .ctrlC: return "Control C"
        case .left: return "Left arrow"
        case .up: return "Up arrow"
        case .down: return "Down arrow"
        case .right: return "Right arrow"
        }
    }
}

/// Server limits for `POST .../resize` (cols 2...500, rows 2...200). Returns nil when the size did not change.
public struct TermSize: Equatable, Sendable {
    public var cols: Int
    public var rows: Int
    public init(cols: Int, rows: Int) { self.cols = min(500, max(2, cols)); self.rows = min(200, max(2, rows)) }
}

/// Everything the terminal panel needs from the Mac. `BoathouseAPI` is the real one; the preview uses a fake.
public protocol TerminalSource: Sendable {
    func terminals(agentId: String) async throws -> [CodingTerminal]
    func terminalPage(_ id: String, after: Int) async throws -> TermPage
    func terminalInput(_ id: String, _ data: String) async throws
    func terminalResize(_ id: String, _ size: TermSize) async throws
    /// The live pty websocket (url + bearer token), or nil to poll only.
    func terminalSocket(_ id: String) -> (url: URL, token: String)?
}

extension TerminalSource {
    public func terminalSocket(_ id: String) -> (url: URL, token: String)? { nil }
}

/// Websocket frames of `/api/coding/terminals/:id/ws`. Pure so the wire shapes are testable.
public enum TermFrame: Equatable, Sendable {
    case hello(pty: Bool)
    case out(String)
    case exit

    public static func decode(_ text: String) -> TermFrame? {
        guard let o = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any], let t = o["t"] as? String else { return nil }
        switch t {
        case "hello": return .hello(pty: o["pty"] as? Bool ?? false)
        case "out": return (o["d"] as? String).flatMap { $0.isEmpty ? nil : .out($0) }
        case "exit": return .exit
        default: return nil
        }
    }
    public static func input(_ d: String) -> String { json(["t": "in", "d": d]) }
    public static func resize(_ s: TermSize) -> String { json(["t": "resize", "cols": s.cols, "rows": s.rows]) }
    /// Event text (not a pty) has bare \n; xterm needs \r\n.
    public static func fixEol(_ s: String) -> String {
        s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\n", with: "\r\n")
    }
    private static func json(_ o: [String: Any]) -> String {
        String(data: (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? "{}"
    }
}

extension BoathouseAPI: TerminalSource {
    public func terminalSocket(_ id: String) -> (url: URL, token: String)? {
        guard PairingInput.isAllowed(baseURL), var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { return nil }
        c.scheme = c.scheme?.lowercased() == "https" ? "wss" : "ws"
        let base = c.path.hasSuffix("/") ? String(c.path.dropLast()) : c.path
        c.path = base + "/api/coding/terminals/\(Self.seg(id))/ws"
        return c.url.map { ($0, token) }
    }
    public func terminals(agentId: String) async throws -> [CodingTerminal] {
        try await call("GET", "/api/coding/terminals", query: ["agentId": agentId])
    }
    public func terminalPage(_ id: String, after: Int) async throws -> TermPage {
        try await call("GET", "/api/coding/terminals/\(Self.seg(id))/term", query: ["after": String(after)])
    }
    /// Owner or paired-device auth only (the bearer token); the server refuses anyone else.
    public func terminalInput(_ id: String, _ data: String) async throws {
        let _: Empty = try await call("POST", "/api/coding/terminals/\(Self.seg(id))/input", body: ["data": data])
    }
    public func terminalResize(_ id: String, _ size: TermSize) async throws {
        let _: Empty = try await call("POST", "/api/coding/terminals/\(Self.seg(id))/resize", body: ["cols": size.cols, "rows": size.rows])
    }
    /// URLComponents encodes the path itself; only a slash could change the route, so it is dropped.
    static func seg(_ s: String) -> String { s.replacingOccurrences(of: "/", with: "") }
}

/// One terminal connection at a time. `start` cancels the previous poll loop before the new one runs, and a stale loop's
/// pages are dropped by generation, so reopening, retrying or returning from the background never stacks viewers.
@MainActor
public final class TermStream {
    public private(set) var generation = 0
    public private(set) var running = false
    private var task: Task<Void, Never>?
    public init() {}

    public func start(id: String, source: TerminalSource, intervalNs: UInt64 = 300_000_000,
                      draw: @escaping @MainActor (_ reset: Bool, _ text: String) -> Void,
                      failed: @escaping @MainActor (String?) -> Void = { _ in }) {
        stop()
        generation += 1
        let gen = generation
        running = true
        task = Task { [weak self] in
            var cursor = TermCursor()
            var failures = 0
            while !Task.isCancelled {
                do {
                    var guardN = 0
                    var page: TermPage
                    repeat {
                        page = try await source.terminalPage(id, after: cursor.after)
                        guard let self, self.generation == gen, !Task.isCancelled else { return }
                        let out = cursor.apply(page)
                        if out.reset || !out.text.isEmpty { draw(out.reset, out.text) }
                        guardN += 1
                    } while TermCursor.more(page) && guardN < 8
                    failed(nil)
                    failures = 0
                } catch {
                    guard let self, self.generation == gen, !Task.isCancelled else { return }
                    failed(error.localizedDescription)
                    failures += 1
                }
                // A dead link backs off (1 s doubling to 15 s, jittered) instead of polling every 300 ms.
                let wait = failures == 0 ? Double(intervalNs) / 1e9 : max(Double(intervalNs) / 1e9, Backoff.delay(attempt: failures - 1, base: 1, cap: 15))
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            }
        }
    }

    public func stop() {
        task?.cancel()
        task = nil
        running = false
    }
}

/// One live pty websocket. `onFrame` gets decoded frames; `onClose` fires once when the socket ends (never opened or dropped).
@MainActor
public final class TermSocket {
    private let ws: URLSessionWebSocketTask
    private var dead = false
    public private(set) var opened = false
    private let onFrame: (TermFrame) -> Void
    private let onClose: () -> Void

    public init(url: URL, token: String, onFrame: @escaping (TermFrame) -> Void, onClose: @escaping () -> Void) {
        ws = URLSession.shared.webSocketTask(with: url, protocols: ["bearer.\(token)"])
        self.onFrame = onFrame; self.onClose = onClose
        ws.resume()
        receive()
    }
    private func receive() {
        ws.receive { [weak self] r in
            Task { @MainActor in
                guard let self, !self.dead else { return }
                switch r {
                case .failure: self.finish()
                case .success(let m):
                    if case .string(let s) = m, let f = TermFrame.decode(s) {
                        if case .hello = f { self.opened = true }
                        self.onFrame(f)
                    }
                    self.receive()
                }
            }
        }
    }
    public func send(_ text: String) async throws { try await ws.send(.string(text)) }
    private func finish() { guard !dead else { return }; dead = true; ws.cancel(with: .goingAway, reason: nil); onClose() }
    /// Caller-initiated close: no `onClose`.
    public func close() { dead = true; ws.cancel(with: .goingAway, reason: nil) }
}

/// Keystrokes go out in order, one request at a time; bytes typed while a request is in flight ride the next one.
@MainActor
public final class TermWriter {
    private var pending = ""
    private var busy = false
    private let send: (String) async throws -> Void
    public var onError: ((String) -> Void)?
    public init(send: @escaping (String) async throws -> Void) { self.send = send }

    public func write(_ data: String) {
        guard !data.isEmpty else { return }
        pending += data
        guard !busy else { return }
        busy = true
        Task { @MainActor in
            var failures = 0
            while !pending.isEmpty {
                let chunk = String(pending.prefix(8192))
                do {
                    try await send(chunk)
                    pending.removeFirst(chunk.count) // only once the Mac has it: keystrokes typed during a drop are not lost
                    failures = 0
                } catch {
                    onError?(error.localizedDescription)
                    failures += 1
                    if failures >= 5 { break } // give up for now; the chunk stays and goes out with the next keystroke
                    try? await Task.sleep(nanoseconds: UInt64(Backoff.delay(attempt: failures - 1, base: 0.5, cap: 4) * 1_000_000_000))
                }
            }
            busy = false
        }
    }
}

/// Fake Mac for `-terminal-preview` and tests: one live Claude session that echoes what you type.
public final class PreviewTerminalSource: TerminalSource, @unchecked Sendable {
    private let lock = NSLock()
    private var buf = "\u{1b}[38;5;208m╭──────────────────────────╮\u{1b}[0m\r\n\u{1b}[38;5;208m│\u{1b}[0m \u{1b}[1m✻ Claude Code\u{1b}[0m preview  \u{1b}[38;5;208m│\u{1b}[0m\r\n\u{1b}[38;5;208m╰──────────────────────────╯\u{1b}[0m\r\n\r\n\u{1b}[32m>\u{1b}[0m "
    public private(set) var inputs: [String] = []
    public private(set) var sizes: [TermSize] = []
    public private(set) var pageCalls = 0
    public init() {}
    public func terminals(agentId: String) async throws -> [CodingTerminal] {
        [CodingTerminal(id: "preview-claude", agentId: agentId, cli: "Claude Code", title: "boathouse", startedAt: 0, live: true, interactive: true),
         CodingTerminal(id: "preview-cursor", agentId: agentId, cli: "Cursor", title: "finished run", startedAt: 0, live: false, interactive: false)]
    }
    public func terminalPage(_ id: String, after: Int) async throws -> TermPage {
        lock.withLock {
            pageCalls += 1
            let all = Array(buf.unicodeScalars)
            let start = min(max(0, after), all.count)
            return TermPage(text: String(String.UnicodeScalarView(all[start...])), next: all.count, reset: false)
        }
    }
    public func terminalInput(_ id: String, _ data: String) async throws {
        lock.withLock {
            inputs.append(data)
            buf += data == "\r" ? "\r\n\u{1b}[32m>\u{1b}[0m " : data.unicodeScalars.allSatisfy({ $0.value >= 32 }) ? data : ""
        }
    }
    public func terminalResize(_ id: String, _ size: TermSize) async throws {
        lock.withLock { sizes.append(size) }
    }
}
