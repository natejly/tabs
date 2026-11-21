import BoathouseKit
import SwiftUI

/// The Bot's mood as the Crewmate draws it: from status, a pending approval and the transcript (`AvatarMood`), mapped to the seven engine moods.
/// Owns the "finished" timestamp and the one wake-up when a time window ends (asleep, an error fading); `fixed` pins it (cards that show a state, the gallery).
struct PresenceMood<Content: View>: View {
    @Environment(AppState.self) private var state
    let agent: Agent?
    var fixed: MateMood?
    @ViewBuilder let content: (MateMood) -> Content
    @State private var tick = false
    @State private var finishedAt: Date?

    var body: some View {
        let _ = tick
        let id = agent?.id ?? "bot"
        let res = AvatarMood.of(status: agent?.status ?? .idle, needsApproval: state.approvalBotIds.contains(id), entries: state.entries[id] ?? [],
                                talking: agent != nil && SpeakingNow.shared.agentId == id, finishedAt: finishedAt)
        content(fixed ?? MateMood(res.mood))
            .onChange(of: agent?.status) { old, new in if let old, let new, AvatarAnim.finishedWork(from: old, to: new) { finishedAt = Date() } }
            .task(id: res.until) {
                guard fixed == nil, let u = res.until, u > Date() else { return }
                try? await Task.sleep(for: .seconds(u.timeIntervalSinceNow + 0.05))
                if !Task.isCancelled { tick.toggle() }
            }
    }
}

/// The Bot's Crewmate: shape and color from `avatar.mate` (else derived from the id, exactly as desktop's `mateFor`), mood from `PresenceMood`,
/// outline in dark themes and solid in light ones. The drawing is `CrewmateView`, shared with the macOS notch (BoathouseKit/Crewmate.swift).
/// Animates only while on screen, the app is active, Reduce Motion is off and the owner has not turned animated avatars off; otherwise one still frame.
struct BotCrewmate: View {
    @Environment(AppState.self) private var state
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.scenePhase) private var phase
    @AppStorage(PresencePref.key) private var presence = PresencePref.on
    let agent: Agent?
    var size: CGFloat = 32
    /// Pins the mood (the approval card, a card that already computed it); otherwise it follows status and the transcript.
    var fixed: MateMood?
    /// Draw one frame and never animate (tiny cells in a crew icon).
    var still = false
    @State private var visible = false

    var body: some View {
        let look = Mate.for(agent)
        // The wiggle (waiting) and shake (error) only call the owner to a Bot whose chat is not open.
        let unseen = state.path.last != .chat(agent?.id ?? "")
        PresenceMood(agent: agent, fixed: fixed) { mood in
            CrewmateView(shape: look.mateShape, color: look.hex, mood: mood, size: size, seed: CrewGeo.seed(agent?.id ?? agent?.name ?? "bot"),
                         animate: !still && presence && !reduce && visible && phase == .active, nudge: unseen,
                         solid: scheme == .light, hole: scheme == .dark)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(agent?.name ?? "Bot"): \(Self.words[mood] ?? "idle")")
        }
        .allowsHitTesting(false)
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }

    private static let words: [MateMood: String] = [.idle: "idle", .thinking: "thinking", .working: "working", .waiting: "waiting for your approval", .error: "hit an error", .done: "finished the task", .sleepy: "asleep", .happy: "happy"]
}

extension Color {
    /// The Bot's Crewmate color (cards, the approval card, the composer).
    init(mateOf agent: Agent?) { self.init(hex: Mate.for(agent).hex) }
}

/// The new-Bot color picker palette.
enum Bean {
    static let colors: [(name: String, hex: UInt32)] = [
        ("teal", 0x2BB3A3), ("coral", 0xF07B6B), ("lilac", 0x9B8CF2), ("sage", 0x7FB685),
        ("sky", 0x5DA9E9), ("butter", 0xF2C14E), ("rose", 0xE58FB5), ("tangerine", 0xF39A4B),
    ]
    static func color(_ h: UInt32) -> Color { Color(red: Double((h >> 16) & 0xff) / 255, green: Double((h >> 8) & 0xff) / 255, blue: Double(h & 0xff) / 255) }
}

/// Which Bot's voice reply is playing right now (set by the call overlay), so its Crewmate can talk everywhere.
@MainActor @Observable
final class SpeakingNow {
    static let shared = SpeakingNow()
    var agentId: String?
}

/// The animated-avatar preference: on unless the owner turned it off on this phone.
enum PresencePref { static let key = "avatar.presence"; static let on = true }

/// iPhone-folder style crew icon: frosted squircle with a 2x2 (up to 4) or 3x3 (5+, first 9) grid of member Crewmates; no members shows the group icon.
struct CrewAvatar: View {
    let members: [Agent]
    var size: CGFloat = 32

    var body: some View {
        let n = min(members.count, 9), cols = n > 4 ? 3 : 2, pad = size * 0.14, gap = size * 0.06
        let cell = (size - 2 * pad - CGFloat(cols - 1) * gap) / CGFloat(cols)
        let shape = RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
        ZStack {
            if n == 0 { BHIcon(name: "usersGroup", size: size * 0.5).foregroundStyle(Theme.text3) } else {
                VStack(spacing: gap) {
                    ForEach(0..<cols, id: \.self) { r in
                        HStack(spacing: gap) {
                            ForEach(0..<cols, id: \.self) { c in
                                let i = r * cols + c
                                if i < n { BotCrewmate(agent: members[i], size: cell, still: true) } else { Color.clear.frame(width: cell, height: cell) }
                            }
                        }
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .background(Theme.surface2, in: shape)
        .overlay(shape.strokeBorder(Theme.text3.opacity(0.25), lineWidth: 0.5))
        .accessibilityHidden(true)
    }
}

#if DEBUG
/// Launch with `-avatarGallery`: every shape in every mood, outline on dark and solid on light.
struct AvatarGallery: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ForEach([ColorScheme.dark, .light], id: \.self) { scheme in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(scheme == .dark ? "Outline (dark)" : "Solid (light)").font(.caption.bold())
                        ForEach(Array(MateMood.allCases.enumerated()), id: \.offset) { _, mood in
                            HStack(spacing: 6) {
                                ForEach(Array(MateShape.allCases.enumerated()), id: \.offset) { i, shape in
                                    CrewmateView(shape: shape, color: Mate.colors[i % Mate.colors.count].hex, mood: mood, size: 36, seed: i + 1, animate: false, solid: scheme == .light, hole: scheme == .dark)
                                }
                                Text(mood.rawValue).font(.system(size: 10))
                            }
                        }
                    }
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(scheme == .dark ? Color(red: 0x0B / 255, green: 0x0B / 255, blue: 0x10 / 255) : Color(red: 0xF6 / 255, green: 0xF5 / 255, blue: 0xF2 / 255))
                    .environment(\.colorScheme, scheme)
                }
            }.padding()
        }
    }
}
#endif
