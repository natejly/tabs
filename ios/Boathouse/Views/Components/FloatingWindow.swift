import SwiftUI
import UIKit

/// Hosts a view in its own window above sheets, so a floating overlay (the voice call) stays on top of everything.
/// The window is sized to the content at the top of the screen, so touches below it reach the app.
struct FloatingWindow<Content: View>: UIViewRepresentable {
    var shown: Bool
    @ViewBuilder var content: () -> Content

    final class Coordinator {
        var window: UIWindow?
        var height: CGFloat = 0
        func resize() {
            guard let w = window, let scene = w.windowScene else { return }
            let top = scene.windows.first { $0 !== w }?.safeAreaInsets.top ?? 0
            w.frame = CGRect(x: 0, y: 0, width: scene.screen.bounds.width, height: max(1, top + height + 8))
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> UIView { UIView(frame: .zero) }

    func updateUIView(_ view: UIView, context: Context) {
        let c = context.coordinator
        guard shown else { c.window?.isHidden = true; c.window = nil; return }
        let root = AnyView(content().fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in c.height = h; c.resize() }
            .frame(maxHeight: .infinity, alignment: .top))
        if let host = c.window?.rootViewController as? UIHostingController<AnyView> { host.rootView = root; return }
        DispatchQueue.main.async {
            guard c.window == nil, let scene = view.window?.windowScene else { return }
            let w = UIWindow(windowScene: scene)
            let host = UIHostingController(rootView: root)
            host.view.backgroundColor = .clear
            w.rootViewController = host
            w.windowLevel = .alert - 1
            w.backgroundColor = .clear
            c.window = w
            c.resize()
            w.isHidden = false
        }
    }

    static func dismantleUIView(_ view: UIView, coordinator: Coordinator) { coordinator.window?.isHidden = true; coordinator.window = nil }
}
