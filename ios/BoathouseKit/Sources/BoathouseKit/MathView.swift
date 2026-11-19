import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit
import WebKit
#endif

/// Math in chat text, rendered like the desktop (KaTeX via remark-math: `$…$`, `$$…$$`, `\(…\)`, `\[…\]`).
public enum MathText {
    private static let inlineMath = try! NSRegularExpression(pattern: #"\\\(.+?\\\)|\\\[.+?\\\]|\$\$.+?\$\$|(?<![\\$\w])\$(?=\S)[^$\n]*?\S\$(?![\w$])"#)
    /// True when a line of text has inline math worth rendering with KaTeX.
    public static func hasMath(_ s: String) -> Bool {
        guard s.contains("$") || s.contains("\\(") || s.contains("\\[") else { return false }
        return inlineMath.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }
}

#if canImport(UIKit)
/// A small, offline KaTeX view (bundled in BoathouseKit). Sizes itself to the rendered height.
public struct MathView: View {
    let text: String
    let block: Bool
    @State private var height: CGFloat = 24
    @Environment(\.colorScheme) private var scheme
    public init(_ text: String, block: Bool) { self.text = text; self.block = block }
    public var body: some View {
        MathWeb(text: text, block: block, color: scheme == .dark ? "#f2f2f2" : "#1a1a1a", height: $height)
            .frame(height: height)
            .accessibilityLabel(text)
    }
}

private struct MathWeb: UIViewRepresentable {
    let text: String
    let block: Bool
    let color: String
    @Binding var height: CGFloat

    func makeCoordinator() -> Coordinator { Coordinator(height: $height) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(context.coordinator, name: "size")
        let w = WKWebView(frame: .zero, configuration: cfg)
        w.isOpaque = false
        w.backgroundColor = .clear
        w.scrollView.backgroundColor = .clear
        w.scrollView.isScrollEnabled = block // wide equations scroll sideways
        w.scrollView.bounces = false
        w.navigationDelegate = context.coordinator
        context.coordinator.pending = (text, block, color)
        if let html = Bundle.module.url(forResource: "index", withExtension: "html", subdirectory: "katex") {
            w.loadFileURL(html, allowingReadAccessTo: html.deletingLastPathComponent())
        }
        return w
    }

    func updateUIView(_ w: WKWebView, context: Context) {
        context.coordinator.pending = (text, block, color)
        if context.coordinator.loaded { context.coordinator.render(w) }
    }

    static func dismantleUIView(_ w: WKWebView, coordinator: Coordinator) {
        w.configuration.userContentController.removeScriptMessageHandler(forName: "size")
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        var height: Binding<CGFloat>
        var loaded = false
        var pending: (String, Bool, String)?
        private var shown: String?
        init(height: Binding<CGFloat>) { self.height = height }

        func webView(_ w: WKWebView, didFinish navigation: WKNavigation!) { loaded = true; render(w) }

        func render(_ w: WKWebView) {
            guard let (t, b, c) = pending else { return }
            let key = "\(b)|\(c)|\(t)"
            if key == shown { return }
            shown = key
            guard let data = try? JSONSerialization.data(withJSONObject: [t, c]), let args = String(data: data, encoding: .utf8) else { return }
            w.evaluateJavaScript("(function(a){render(a[0], \(b), a[1])})(\(args))")
        }

        func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
            guard let n = m.body as? NSNumber else { return }
            let h = max(18, CGFloat(truncating: n))
            DispatchQueue.main.async { if abs(self.height.wrappedValue - h) > 0.5 { self.height.wrappedValue = h } }
        }
    }
}
#endif
