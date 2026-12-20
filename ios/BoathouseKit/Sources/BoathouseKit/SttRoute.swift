import Foundation

/// Call transcription choice, matching the desktop `transcriber` setting.
public enum Transcriber: String, Sendable, CaseIterable {
    /// gpt-live-transcribe over the server's `/api/voice/live/ws`.
    case live
    /// Apple's SFSpeechRecognizer, on-device when the phone supports it.
    case apple
}

/// Which recognizer takes a turn (desktop: `lib/talk/sttRoute.ts`). Picked fresh every turn: the owner's choice when
/// it is up, else the other one. A dropped live socket falls back to Apple; the next turn returns to live once it reconnects.
public enum SttRoute {
    /// Apple on-device speech is the default. Live transcription is the choice only when the Mac says its switch is on and a key makes it usable
    /// (Settings > Voice > Live call transcription, off by default, unverified).
    public static func choice(_ info: VoiceInfo?) -> Transcriber { info?.live?.ready == true ? .live : .apple }

    public static func pick(_ choice: Transcriber, liveUp: Bool, appleUp: Bool) -> Transcriber? {
        func up(_ t: Transcriber) -> Bool { t == .live ? liveUp : appleUp }
        if up(choice) { return choice }
        let other: Transcriber = choice == .live ? .apple : .live
        return up(other) ? other : nil
    }

    /// Delay before reopening a dropped live socket: 1 s, 2 s, 4 s … capped at 30 s.
    public static func retryMs(_ attempt: Int) -> Int { min(30_000, 1000 << min(max(0, attempt), 15)) }
}

/// One message from `/api/voice/live/ws`.
public enum LiveSttMessage: Equatable, Sendable {
    case ready, delta(String), final(String), turnError, error(String)

    public static func parse(_ text: String) -> LiveSttMessage? {
        guard let d = text.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let t = o["type"] as? String else { return nil }
        switch t {
        case "ready": return .ready
        case "delta": return (o["text"] as? String).map { .delta($0) }
        case "final": return .final(((o["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
        case "turn_error": return .turnError
        case "error": return .error((o["message"] as? String) ?? "live transcription failed")
        default: return nil
        }
    }
}
