import SwiftUI
import UIKit

/// Everything the sidebar can open. To add a screen: add a case, a row in SidebarView's "More" section, and a branch in `DestinationView`.
enum NavDestination: Hashable {
    case chat(String)          // Bot id
    case crew(String)          // Crew id
    case crewDetails(String)   // Crew id
    case botEditor(String)     // Bot id
    case files(String)         // Bot id
    case context(String)       // Bot id
    case library, apps, crews
    case backends              // Settings > Backends
    case memory                // what the Bots remember (the /memory command)
    case coding(String?)       // Coding: sessions, terminals (this Bot, or every Bot when nil), missions, crews, workers
    case settings              // the server's Settings pages (general, plugins), not the app sheet
    case viewer(ViewerItem)    // fullscreen file/canvas/doc viewer pushed from library or files
}

struct DestinationView: View {
    let dest: NavDestination
    var body: some View {
        Group {
        switch dest {
        case .chat(let id): ChatView(id: id)
        case .crew(let id): CrewView(id: id)
        case .crewDetails(let id): CrewDetailsView(id: id)
        case .botEditor(let id): BotEditorView(id: id)
        case .files(let id): FilesView(agentId: id)
        case .context(let id): ContextView(agentId: id)
        case .library: LibraryHubView()
        case .apps: AppsView()
        case .crews: CrewsListView()
        case .coding(let id): WorkView(terminalAgents: id.map { [$0] })
        case .memory: MemoryFilesSettingsView()
        case .backends: ServersView()
        case .settings: SettingsPagesView()
        case .viewer(let item): ViewerSheet(item: item, embedded: true)
        }
        }
        .modifier(EdgeSwipeBack())
    }
}

/// Swipe right from the left edge goes back, even where a scroll view or custom header would swallow the system gesture.
private struct EdgeSwipeBack: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    func body(content: Content) -> some View {
        content.overlay(alignment: .leading) {
            Color.clear.frame(width: 18).contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 12, coordinateSpace: .global).onEnded { v in
                    if v.translation.width > 70, abs(v.translation.height) < 80 { dismiss() }
                })
                .accessibilityHidden(true)
        }
    }
}

struct PlaceholderView: View {
    let title: String
    var note: String?
    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: "hammer").font(.largeTitle).foregroundStyle(Theme.text3)
            Text(title).font(.headline)
            Text("Coming soon on the phone. Open Boathouse on your Mac for now.").font(.footnote).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// The custom chat header hides the system nav bar; keep the edge-swipe back gesture working.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }
    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool { viewControllers.count > 1 }
    /// Let the edge swipe run alongside chat scrolling and drag gestures instead of losing to them.
    public func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { g == interactivePopGestureRecognizer }
}
