import AppIntents
import SwiftUI
import WidgetKit

@main
struct BoathouseControls: WidgetBundle {
    var body: some Widget { CallControl() }
}

/// Control Center button. TalkIntent has openAppWhenRun, so the system runs it in the app.
struct CallControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.natejly.boathouse.call") {
            ControlWidgetButton(action: TalkIntent()) { Label("Call Boathouse", systemImage: "phone.fill") }
        }
        .displayName("Call Boathouse")
        .description("Start a live voice call with your main Bot.")
    }
}
