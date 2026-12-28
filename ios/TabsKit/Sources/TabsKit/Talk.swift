import Foundation

public struct TalkReplyItem: Equatable, Sendable {
    public var id: String
    public var text: String
    public var streaming: Bool
    public var proactive: Bool
    public init(id: String, text: String, streaming: Bool, proactive: Bool) {
        self.id = id; self.text = text; self.streaming = streaming; self.proactive = proactive
    }
}

public enum TalkAudio {
    /// A headset, wired or Bluetooth: the call plays there instead of the loudspeaker.
    public static func privateRoute(_ portTypes: [String]) -> Bool {
        portTypes.contains { $0.localizedCaseInsensitiveContains("bluetooth") || $0.localizedCaseInsensitiveContains("headphones") }
    }
    /// Speaker unless a headset is plugged in.
    public static func useSpeaker(privateRoute: Bool) -> Bool { !privateRoute }
    /// AVSpeechUtterance rate for the desktop's words-per-minute setting (160 is the natural pace, rate 0.5).
    public static func rate(wpm: Int) -> Float { min(max(0.5 * Float(wpm) / 160, 0.35), 0.65) }
}

/// What stops a call from hearing the owner, in the desktop's mic-hint words.
public enum TalkProblem: Equatable, Sendable {
    case mic, speech, offline
    public var message: String {
        switch self {
        case .mic: "The microphone is off for Tabs. Turn it on in Settings."
        case .speech: "Speech recognition is off for Tabs. Turn it on in Settings."
        case .offline: "Not connected to your Mac."
        }
    }
    public var needsSettings: Bool { self != .offline }
}

/// The call's 5-bar wave (lib/talk/wave.ts): who is loud right now.
public enum TalkWave {
    public enum Source: Equatable, Sendable { case user, agent, idle }
    public static let bars = 5
    public static let floor = 0.02
    /// Agent playback wins while it is actually loud; otherwise the mic; otherwise idle.
    public static func source(mic: Double, out: Double, floor: Double = TalkWave.floor) -> Source {
        out > floor ? .agent : mic > floor ? .user : .idle
    }
    /// Bar height 0...1 for a raw level.
    public static func bar(_ level: Double) -> Double { min(1, level * 8) }
}

public enum TalkPhase: Equatable, Sendable { case listening, thinking, speaking, waiting, ending }

public struct TalkLine: Identifiable, Equatable, Sendable {
    public enum Who: Sendable { case user, bot, status }
    public var id: Int
    public var who: Who
    public var text: String
    public init(id: Int, who: Who, text: String) { self.id = id; self.who = who; self.text = text }
}

public struct TalkState: Equatable, Sendable {
    public var phase = TalkPhase.listening
    public var busy = false
    public var ttsPlaying = false
    public var now: Double
    public var lastActivity: Double
    public var announced: [String] = []
    /// Approvals on screen still undecided: the call is paused (utterances are not sent) until they resolve.
    public var pending: [String] = []
    public init(now: Double) { self.now = now; lastActivity = now }
}

public enum TalkEvent: Equatable, Sendable {
    case speechStart, utterance(String), botText, botBusy(Bool), tts(Bool)
    case approvalPending(String), approvalResolved(String), tick(Double), end
}

public enum TalkAction: Equatable, Sendable { case stopSpeech, interrupt, send(String), say(String), end }

/// The desktop's call machine (lib/talk/machine.ts) as a pure reducer.
public enum TalkMachine {
    public static let idleEnd = 5.0 * 60

    public static func reduce(_ s: TalkState, _ e: TalkEvent) -> (state: TalkState, actions: [TalkAction]) {
        if s.phase == .ending, case .tick = e {} else if s.phase == .ending { return (s, []) }
        func touch(_ x: TalkState) -> TalkState { var x = x; x.lastActivity = x.now; return x }
        func settle(_ x: TalkState) -> TalkState {
            var x = x
            x.phase = x.ttsPlaying ? .speaking : !x.pending.isEmpty ? .waiting : x.busy ? .thinking : .listening
            return x
        }
        var n = s
        switch e {
        case .speechStart:
            guard s.ttsPlaying else { return (touch(s), []) }
            n.ttsPlaying = false
            return (settle(touch(n)), [.stopSpeech] + (s.busy ? [.interrupt] : []))
        case .utterance(let raw):
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { return (s, []) }
            if !s.pending.isEmpty { return (touch(s), []) }
            n.ttsPlaying = false; n.busy = true; n.phase = .thinking
            return (touch(n), (s.ttsPlaying ? [.stopSpeech] : []) + (s.busy ? [.interrupt] : []) + [.send(text)])
        case .botText: return (touch(s), [])
        case .botBusy(let b):
            n.busy = b
            if !b { n.pending = [] }
            return (settle(touch(n)), [])
        case .tts(let p):
            n.ttsPlaying = p
            return (settle(touch(n)), [])
        case .approvalPending(let id):
            if s.announced.contains(id) { return (s, []) }
            n.announced.append(id); n.pending.append(id)
            return (settle(touch(n)), [.say("I need your OK on screen")])
        case .approvalResolved(let id):
            guard s.pending.contains(id) else { return (s, []) }
            n.pending.removeAll { $0 == id }
            return (settle(touch(n)), [])
        case .tick(let now):
            n.now = now
            if s.phase != .ending, !s.busy, !s.ttsPlaying, now - s.lastActivity >= idleEnd {
                n.phase = .ending
                return (n, [.say("Ending our call"), .end])
            }
            return (n, [])
        case .end:
            n.phase = .ending
            return (n, [.stopSpeech] + (s.busy ? [.interrupt] : []) + [.end])
        }
    }

    /// "03:12", or "1:02:03" past an hour.
    public static func elapsed(_ seconds: Double) -> String {
        let t = max(0, Int(seconds)), h = t / 3600
        let m = String(format: "%02d", t % 3600 / 60), s = String(format: "%02d", t % 60)
        return h > 0 ? "\(h):\(m):\(s)" : "\(m):\(s)"
    }
    public static func pill(bot: String, seconds: Double) -> String { "Talking with \(bot) · \(elapsed(seconds))" }
    /// Seconds of quiet before a spoken sentence counts as finished.
    public static let pauses: [Double] = [0.3, 0.5, 0.7, 1, 1.5, 2]
}

public enum TalkReply {
    /// The newest finished reply that started after the call did. Nil while it is still streaming.
    public static func next(_ items: [TalkReplyItem], baseline: Set<String>, already: String?) -> String? {
        for e in items.reversed() {
            if baseline.contains(e.id) || e.proactive { continue }
            if e.streaming { return nil }
            let t = plain(e.text)
            guard !t.isEmpty else { continue }
            return t == already ? nil : t
        }
        return nil
    }

    /// The Bot answered the owner's newest message with a reaction: a whole reply on screen, but nothing to hear.
    public static func onlyReacted(_ entries: [Entry]) -> Bool {
        for e in entries.reversed() { if case .userMessage(let m) = e.body { return m.reactions?.contains { $0.by == "bot" } ?? false } }
        return false
    }

    /// Enough markdown removal for a spoken reply. The Mac's full cleaner is the one the desktop uses.
    public static func plain(_ text: String) -> String {
        var s = text
        if let re = try? NSRegularExpression(pattern: "```[\\s\\S]*?```") {
            s = re.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: " there's a code block in the chat. ")
        }
        if let re = try? NSRegularExpression(pattern: "\\[([^\\]]*)\\]\\([^)]*\\)") {
            s = re.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "$1")
        }
        s = s.replacingOccurrences(of: "https?://\\S+", with: "link", options: .regularExpression)
        s = s.replacingOccurrences(of: "[#*`]", with: "", options: .regularExpression)
        return s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// True when this finished sentence is the owner hanging up. Exact parting lines only, so "bye the way" never ends a call.
    public static func isGoodbye(_ text: String) -> Bool {
        let n = text.lowercased().replacingOccurrences(of: "[^a-z0-9' ]", with: " ", options: .regularExpression).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        let exact: Set<String> = ["bye", "bye bye", "goodbye", "good bye", "hang up", "end the call", "end this call", "that's all", "thats all", "that's all bye", "thats all bye", "talk later", "talk to you later", "good night", "goodnight"]
        return exact.contains(n)
    }
}
