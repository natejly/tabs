import CoreGraphics
import Foundation

// A Bot's browser streamed to the phone (P77): the server's `/api/boathouse-browser/:id/ws` feed (JPEG screencast frames, state, dialogs, native select options,
// the file chooser, "page copied text") and, only after the owner turned on "Let a paired phone take control of Bot browsers" and the phone took control, the
// input going back. Pure shapes here so the wire is testable; the screen is Views/Work/BrowserWatchView.swift. Page strings are page data: show them as text only.

public struct BrowserPageState: Equatable, Sendable {
    public var running = false, held = false, handoff = false, visible = false, desktop = false, canBack = false, canForward = false
    public var url = "", title = ""
    public init(running: Bool = false, held: Bool = false, handoff: Bool = false, visible: Bool = false, desktop: Bool = false, canBack: Bool = false, canForward: Bool = false, url: String = "", title: String = "") {
        self.running = running; self.held = held; self.handoff = handoff; self.visible = visible; self.desktop = desktop; self.canBack = canBack; self.canForward = canForward; self.url = url; self.title = title
    }
}
public struct BrowserSelectOption: Equatable, Sendable { public var label: String; public var selected: Bool; public var disabled: Bool }
public enum BrowserDialogKind: String, Sendable { case alert, confirm, prompt, beforeunload }

public enum BrowserServerMsg: Equatable, Sendable {
    case state(BrowserPageState)
    case frame(w: Int, h: Int, jpeg: Data)
    case dialog(open: Bool, kind: BrowserDialogKind, message: String, prompt: String)
    case select(multiple: Bool, options: [BrowserSelectOption])
    case chooser(open: Bool, multiple: Bool)
    case copied(String)

    public static func decode(_ text: String) -> BrowserServerMsg? {
        guard let o = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any], let t = o["t"] as? String else { return nil }
        func b(_ k: String) -> Bool { o[k] as? Bool ?? false }
        switch t {
        case "state":
            return .state(BrowserPageState(running: b("running"), held: b("held"), handoff: b("handoff"), visible: b("visible"), desktop: b("desktop"), canBack: b("canBack"), canForward: b("canForward"),
                                           url: o["url"] as? String ?? "", title: o["title"] as? String ?? ""))
        case "frame":
            guard let d = (o["data"] as? String).flatMap({ Data(base64Encoded: $0) }) else { return nil }
            return .frame(w: o["w"] as? Int ?? 0, h: o["h"] as? Int ?? 0, jpeg: d)
        case "dialog": return .dialog(open: b("open"), kind: (o["kind"] as? String).flatMap(BrowserDialogKind.init) ?? .alert, message: o["message"] as? String ?? "", prompt: o["prompt"] as? String ?? "")
        case "select":
            let opts = (o["options"] as? [[String: Any]] ?? []).map { BrowserSelectOption(label: $0["label"] as? String ?? "", selected: $0["selected"] as? Bool ?? false, disabled: $0["disabled"] as? Bool ?? false) }
            return .select(multiple: b("multiple"), options: opts)
        case "chooser": return .chooser(open: b("open"), multiple: b("multiple"))
        case "copied": return (o["text"] as? String).map { .copied($0) }
        default: return nil
        }
    }
}

/// What the phone sends. All but `control` are dropped by the server unless the phone holds the browser.
public enum BrowserClientMsg: Equatable, Sendable {
    case control(on: Bool)
    case tap(x: Double, y: Double, clicks: Int)
    case wheel(x: Double, y: Double, dx: Double, dy: Double)
    case text(String)
    case key(String, vk: Int)
    case nav(String, url: String?)
    case dialog(accept: Bool, text: String?)
    case pick([Int])
    case chooserCancel

    /// The messages as JSON text frames. A tap is a press and a release, so it comes out as two.
    public var frames: [String] {
        func j(_ o: [String: Any]) -> String { String(data: (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? "{}" }
        switch self {
        case .control(let on): return [j(["t": "control", "on": on])]
        case .tap(let x, let y, let c): return ["down", "up"].map { j(["t": "mouse", "type": $0, "x": x, "y": y, "button": "left", "clicks": c]) }
        case .wheel(let x, let y, let dx, let dy): return [j(["t": "wheel", "x": x, "y": y, "dx": dx, "dy": dy])]
        case .text(let s): return [j(["t": "text", "text": s])]
        case .key(let k, let vk): return ["down", "up"].map { j(["t": "key", "type": $0, "key": k, "vk": vk, "mods": 0]) }
        case .nav(let op, let url): return [j(["t": "nav", "op": op] .merging(url.map { ["url": $0] } ?? [:]) { a, _ in a })]
        case .dialog(let a, let t): return [j(["t": "dialog", "accept": a] .merging(t.map { ["text": $0] } ?? [:]) { a, _ in a })]
        case .pick(let i): return [j(["t": "pick", "index": i])]
        case .chooserCancel: return [j(["t": "chooser-cancel"])]
        }
    }
}

/// Maps a touch on the picture to the page's CSS pixels. The picture is drawn scaled to fit and centred in `box`; a touch outside it is nil.
public enum BrowserFit {
    public static func page(_ p: CGPoint, box: CGSize, page: CGSize) -> CGPoint? {
        guard page.width > 0, page.height > 0, box.width > 0, box.height > 0 else { return nil }
        let s = min(box.width / page.width, box.height / page.height)
        let w = page.width * s, h = page.height * s
        let ox = (box.width - w) / 2, oy = (box.height - h) / 2
        let x = (p.x - ox) / s, y = (p.y - oy) / s
        guard x >= 0, y >= 0, x <= page.width, y <= page.height else { return nil }
        return CGPoint(x: x.rounded(), y: y.rounded())
    }
}

public extension BoathouseAPI {
    /// `wss://…/api/boathouse-browser/:id/ws` and the bearer for its subprotocol (never a URL token).
    func browserSocket(_ agentId: String) -> (url: URL, token: String)? {
        guard PairingInput.isAllowed(baseURL), var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { return nil }
        c.scheme = c.scheme?.lowercased() == "https" ? "wss" : "ws"
        let base = c.path.hasSuffix("/") ? String(c.path.dropLast()) : c.path
        c.path = base + "/api/boathouse-browser/\(agentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agentId)/ws"
        return c.url.map { ($0, token) }
    }
    /// One file for the page's open file chooser (the last one hands them all to the page). Any number of files; each is held whole while it is sent.
    func browserChooserFile(_ agentId: String, name: String, data: Data, last: Bool) async throws {
        var r = try request("POST", "/api/boathouse-browser/\(agentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agentId)/chooser", query: ["name": name, "last": last ? "1" : "0"], timeout: 120)
        r.httpBody = data
        r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        _ = try await perform(r)
    }
}

/// The live feed. Reconnects with backoff while `keep` is on, so a dropped link (a lock, a tunnel) comes back by itself; `onClose` only reports the gap.
@MainActor
public final class BrowserSocket {
    private var ws: URLSessionWebSocketTask?
    private var stopped = false
    private var attempt = 0
    private let open: () -> (url: URL, token: String)?
    private let onMsg: (BrowserServerMsg) -> Void
    private let onLink: (Bool) -> Void
    public init(open: @escaping () -> (url: URL, token: String)?, onMsg: @escaping (BrowserServerMsg) -> Void, onLink: @escaping (Bool) -> Void) { self.open = open; self.onMsg = onMsg; self.onLink = onLink }

    public func start() { stopped = false; connect() }
    public func stop() { stopped = true; ws?.cancel(with: .goingAway, reason: nil); ws = nil }
    public func send(_ m: BrowserClientMsg) async { for f in m.frames { try? await ws?.send(.string(f)) } }

    private func connect() {
        guard !stopped, let ep = open() else { return }
        let t = URLSession.shared.webSocketTask(with: ep.url, protocols: ["bearer.\(ep.token)"])
        ws = t
        t.resume()
        receive(t)
    }
    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] r in
            Task { @MainActor in
                guard let self, !self.stopped, self.ws === t else { return }
                switch r {
                case .failure:
                    self.onLink(false)
                    self.attempt += 1
                    let d = Backoff.delay(attempt: self.attempt - 1, base: 0.5, cap: 8)
                    try? await Task.sleep(nanoseconds: UInt64(d * 1_000_000_000))
                    self.connect()
                case .success(let m):
                    if self.attempt != 0 { self.attempt = 0 }
                    self.onLink(true)
                    if case .string(let s) = m, let msg = BrowserServerMsg.decode(s) { self.onMsg(msg) }
                    self.receive(t)
                }
            }
        }
    }
}
