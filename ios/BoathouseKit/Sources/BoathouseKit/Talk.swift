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
    public static func bluetooth(_ portTypes: [String]) -> Bool {
        portTypes.contains { $0.localizedCaseInsensitiveContains("bluetooth") }
    }
    /// Speaker when nothing Bluetooth is plugged in. A headset keeps the call.
    public static func useSpeaker(bluetooth: Bool) -> Bool { !bluetooth }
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
}
