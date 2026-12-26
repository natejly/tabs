#if canImport(UIKit) && canImport(WebKit)
import SwiftUI
import UIKit
import WebKit

/// The phone's coding-terminal panel: the Bot's running Claude Code sessions, each openable as a live xterm.
public struct TerminalsPanel: View {
    let agentId: String
    let source: TerminalSource
    let limited: Bool
    let close: () -> Void
    @State private var list: [CodingTerminal] = []
    @State private var loaded = false
    @State private var err: String?

    public init(agentId: String, source: TerminalSource, limited: Bool = false, close: @escaping () -> Void) {
        self.agentId = agentId; self.source = source; self.limited = limited; self.close = close
    }

    public var body: some View {
        NavigationStack {
            List {
                if loaded && list.isEmpty {
                    Text("No coding sessions").foregroundStyle(.secondary)
                }
                ForEach(list) { t in
                    NavigationLink(value: t) {
                        HStack(spacing: 10) {
                            Circle().fill(t.live ? Color.green : Color.gray).frame(width: 8, height: 8)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t.cli).font(.body.weight(.medium))
                                Text(t.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                    }
                    .accessibilityIdentifier("terminalRow-\(t.id)")
                }
                if let err { Text(err).font(.caption).foregroundStyle(.red) }
            }
            .navigationTitle("Terminals")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", action: close) } }
            .navigationDestination(for: CodingTerminal.self) { TerminalScreen(terminal: $0, source: source, limited: limited) }
        }
        .task {
            while !Task.isCancelled {
                do { list = try await source.terminals(agentId: agentId); err = nil } catch { err = Visibility.errorText(error.localizedDescription) }
                loaded = true
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }
}

extension CodingTerminal: Hashable {
    public func hash(into h: inout Hasher) { h.combine(id) }
}

/// One session, full screen: live xterm; the system keyboard types straight into the pty, with an arrow-key row above it.
public struct TerminalScreen: View {
    let terminal: CodingTerminal
    let source: TerminalSource
    @Environment(\.scenePhase) private var scene
    @State private var model = TerminalModel()
    @State private var err: String?

    /// `limited`: the server refuses this phone's typing, so the terminal is watch only.
    let limited: Bool
    private var canType: Bool { terminal.canType && !limited }

    public init(terminal: CodingTerminal, source: TerminalSource, limited: Bool = false) { self.terminal = terminal; self.source = source; self.limited = limited }

    public var body: some View {
        VStack(spacing: 0) {
            TermWebView(model: model)
                .accessibilityIdentifier("terminalWeb")
                .background(Color(red: 0.055, green: 0.059, blue: 0.067))
            if let err { Text(err).font(.caption).foregroundStyle(.red).padding(.horizontal, 12).padding(.vertical, 4) }
            if !canType {
                Text(terminal.canType ? .init("Watch only. Typing needs full control. Run `\(OwnerOnly.command)` on the server, then pair this phone again with that code.") : terminal.live ? "Watch only: this session has no interactive terminal." : "This session has ended.")
                    .font(.footnote).foregroundStyle(.secondary).padding(8)
            }
        }
        .navigationTitle(terminal.cli)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color(red: 0.055, green: 0.059, blue: 0.067), for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(.dark, for: .navigationBar)
        .onAppear { model.configure(terminal: terminal, source: source, canType: canType) { err = $0 } }
        .onChange(of: scene) { _, s in s == .active ? model.connect() : model.disconnect() }
        .onDisappear { model.disconnect() }
    }
}

/// The one accessory row above the system keyboard: arrow keys, straight to the pty.
private final class ArrowWebView: WKWebView {
    var arrows: UIView?
    override var inputAccessoryView: UIView? { arrows }
}

private func arrowBar(_ send: @escaping (String) -> Void) -> UIView {
    let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 320, height: 44))
    let icons: [(TermKey, String)] = [(.left, "arrow.left"), (.up, "arrow.up"), (.down, "arrow.down"), (.right, "arrow.right")]
    var items: [UIBarButtonItem] = [.flexibleSpace()]
    for (k, icon) in icons {
        let b = UIBarButtonItem(image: UIImage(systemName: icon), primaryAction: UIAction { _ in send(k.bytes) })
        b.accessibilityLabel = k.accessibility
        items += [b, .flexibleSpace()]
    }
    bar.items = items
    return bar
}

/// Owns the web view, the single stream and the writer for one open session.
@MainActor @Observable
final class TerminalModel {
    @ObservationIgnored weak var web: WKWebView?
    @ObservationIgnored let stream = TermStream()
    @ObservationIgnored var writer: TermWriter?
    @ObservationIgnored private var terminal: CodingTerminal?
    @ObservationIgnored private var source: TerminalSource?
    @ObservationIgnored private var canType = false
    @ObservationIgnored private var report: (String?) -> Void = { _ in }
    @ObservationIgnored private var ready = false
    @ObservationIgnored private var lastSize: TermSize?
    @ObservationIgnored private var backlog: [(Bool, String)] = []

    func configure(terminal: CodingTerminal, source: TerminalSource, canType: Bool, report: @escaping (String?) -> Void) {
        self.terminal = terminal; self.source = source; self.canType = canType; self.report = report
        writer = canType ? TermWriter { [weak self, source, id = terminal.id] data in
            if let sock = await self?.liveSocket { try await sock.send(TermFrame.input(data)) } else { try await source.terminalInput(id, data) }
        } : nil
        writer?.onError = { report($0) }
        connect()
    }

    @ObservationIgnored private var socket: TermSocket?
    @ObservationIgnored private var fixEol = false
    var liveSocket: TermSocket? { socket?.opened == true ? socket : nil }

    /// Idempotent: always one viewer. Tries the pty websocket; if it fails or drops, polls scrollback (replayed from 0).
    func connect() {
        disconnect()
        guard let terminal, let source else { return }
        guard let ep = source.terminalSocket(terminal.id) else { return poll() }
        socket = TermSocket(url: ep.url, token: ep.token, onFrame: { [weak self] f in
            switch f {
            case .hello(let pty):
                self?.fixEol = !pty
                if let s = self?.lastSize, self?.canType == true { Task { try? await self?.socket?.send(TermFrame.resize(s)) } }
            case .out(let d): self?.draw(false, self?.fixEol == true ? TermFrame.fixEol(d) : d)
            case .exit: break
            }
        }, onClose: { [weak self] in
            self?.socket = nil
            self?.draw(true, "")
            self?.poll()
        })
    }
    private func poll() {
        guard let terminal, let source else { return }
        stream.start(id: terminal.id, source: source, draw: { [weak self] reset, text in self?.draw(reset, text) }, failed: { [weak self] in self?.report($0) })
    }
    func disconnect() { stream.stop(); socket?.close(); socket = nil }

    func attached(_ w: WKWebView) { web = w }
    func pageReady() {
        ready = true
        js("bh.stdin(\(canType))")
        let b = backlog; backlog = []
        for (r, t) in b { draw(r, t) }
    }

    private func draw(_ reset: Bool, _ text: String) {
        guard ready else { backlog.append((reset, text)); return }
        if reset { js("bh.reset()") }
        guard !text.isEmpty, let data = try? JSONEncoder().encode(text), let lit = String(data: data, encoding: .utf8) else { return }
        js("bh.write(\(lit))")
    }

    func typed(_ d: String) { writer?.write(d) }
    func jsError(_ d: String) { report("Terminal: \(d)") }

    func resized(_ size: TermSize) {
        guard size != lastSize, let terminal, canType, let source else { return }
        lastSize = size
        if let sock = liveSocket { Task { try? await sock.send(TermFrame.resize(size)) }; return }
        Task { try? await source.terminalResize(terminal.id, size) }
    }

    private func js(_ s: String) { web?.evaluateJavaScript(s, completionHandler: nil) }
}

private struct TermWebView: UIViewRepresentable {
    let model: TerminalModel

    func makeCoordinator() -> Coordinator { Coordinator(model: model) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(context.coordinator, name: "bh")
        let w = ArrowWebView(frame: .zero, configuration: cfg)
        w.arrows = arrowBar { [model] d in MainActor.assumeIsolated { model.typed(d) } }
        w.isOpaque = false
        w.backgroundColor = UIColor(red: 0.055, green: 0.059, blue: 0.067, alpha: 1)
        w.scrollView.isScrollEnabled = false
        w.scrollView.bounces = false
        w.scrollView.contentInsetAdjustmentBehavior = .never
        model.attached(w)
        if let html = Bundle.module.url(forResource: "index", withExtension: "html", subdirectory: "term") {
            w.loadFileURL(html, allowingReadAccessTo: html.deletingLastPathComponent())
        } else { model.jsError("missing terminal resources") }
        return w
    }

    func updateUIView(_ w: WKWebView, context: Context) {}

    static func dismantleUIView(_ w: WKWebView, coordinator: Coordinator) {
        w.configuration.userContentController.removeScriptMessageHandler(forName: "bh")
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        let model: TerminalModel
        init(model: TerminalModel) { self.model = model }
        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
            guard let body = m.body as? [String: Any], let type = body["type"] as? String else { return }
            MainActor.assumeIsolated {
                switch type {
                case "ready": model.pageReady()
                case "error": if let d = body["d"] as? String { model.jsError(d) }
                case "data": if let d = body["d"] as? String { model.typed(d) }
                case "size":
                    if let c = body["cols"] as? Int, let r = body["rows"] as? Int { model.resized(TermSize(cols: c, rows: r)) }
                default: break
                }
            }
        }
    }
}
#endif
