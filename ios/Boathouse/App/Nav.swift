import SwiftUI

/// Everything the sidebar can open. To add a screen: add a case, a row in SidebarView's "More" section, and a branch in `DestinationView`.
enum NavDestination: Hashable {
    case chat(String)          // Bot id
    case crew(String)          // Crew id
    case botEditor(String)     // Bot id
    case inbox, tasks, routines, library, apps
    case settings              // the server's Settings pages (general, plugins, usage, activity), not the app sheet
}

struct DestinationView: View {
    let dest: NavDestination
    var body: some View {
        switch dest {
        case .chat(let id): ChatView(id: id)
        // PARITY ENTRY POINTS: replace each placeholder with the real view (Views/Parity/).
        case .crew(let id): ChatView(id: id, isCrew: true)       // TODO parity: CrewView (members, Stop crew, Thread/Activity/Settings tabs)
        case .botEditor(let id): PlaceholderView(title: "Bot editor", note: id)  // TODO parity: BotEditorView
        case .inbox: PlaceholderView(title: "Inbox")             // TODO parity: InboxView
        case .tasks: PlaceholderView(title: "Tasks")             // TODO parity: TasksView
        case .routines: PlaceholderView(title: "Routines")       // TODO parity: RoutinesView
        case .library: PlaceholderView(title: "Library")         // TODO parity: LibraryView
        case .apps: PlaceholderView(title: "Apps")               // TODO parity: AppsView
        case .settings: PlaceholderView(title: "Settings")       // TODO parity: SettingsPagesView (no Tweaker pages)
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
