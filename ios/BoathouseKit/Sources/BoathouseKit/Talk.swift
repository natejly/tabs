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

public enum TalkPCM {
    /// Little-endian PCM16, the encoding OpenAI Realtime expects at 24 kHz.
    public static func encode(_ samples: [Float]) -> String {
        var data = Data(capacity: samples.count * 2)
        for s in samples {
            var v = Int16(max(-1, min(1, s)) * 32_767).littleEndian
            data.append(Data(bytes: &v, count: 2))
        }
        return data.base64EncodedString()
    }
    public static func decode(_ b64: String) -> [Float] {
        guard let data = Data(base64Encoded: b64) else { return [] }
        let n = data.count / 2
        return data.withUnsafeBytes { raw in
            let p = raw.bindMemory(to: Int16.self)
            return (0..<n).map { Float(Int16(littleEndian: p[$0])) / 32_767 }
        }
    }
}

public enum TalkSignal: Equatable, Sendable {
    case speechStarted
    case transcript(String)
    case audio(String)
    case responseDone
    case error(String)
    case other
}

public enum TalkWire {
    public static func append(audio: String) -> String {
        #"{"type":"input_audio_buffer.append","audio":"\#(audio)"}"#
    }
    public static func cancel() -> String { #"{"type":"response.cancel"}"# }
    /// Ask the realtime model to read `text` and nothing else. It does not answer on its own.
    public static func speak(_ text: String) -> String {
        let payload: [String: Any] = [
            "type": "response.create",
            "response": [
                "conversation": "none",
                "output_modalities": ["audio"],
                "instructions": "Read the user message aloud exactly as written, word for word. Add nothing, skip nothing, answer nothing.",
                "input": [["type": "message", "role": "user", "content": [["type": "input_text", "text": text]]]],
            ] as [String: Any],
        ]
        let data = (try? JSONSerialization.data(withJSONObject: payload)) ?? Data()
        return String(decoding: data, as: UTF8.self)
    }
    public static func parse(_ text: String) -> TalkSignal {
        guard let data = text.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = o["type"] as? String else { return .other }
        switch type {
        case "input_audio_buffer.speech_started": return .speechStarted
        case "conversation.item.input_audio_transcription.completed":
            let t = (o["transcript"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return t.isEmpty ? .other : .transcript(t)
        case "response.output_audio.delta", "response.audio.delta":
            guard let d = o["delta"] as? String, !d.isEmpty else { return .other }
            return .audio(d)
        case "response.done": return .responseDone
        case "error":
            let err = o["error"] as? [String: Any]
            if err?["code"] as? String == "response_cancel_not_active" { return .other }
            return .error((err?["message"] as? String) ?? "Voice connection failed")
        default: return .other
        }
    }
}

public enum TalkBarge {
    /// Speech while we are playing, or while the Bot is still producing a reply, cuts that reply off.
    public static func cut(playing: Bool, botBusy: Bool, event: TalkSignal) -> Bool {
        if case .speechStarted = event { return playing || botBusy }
        return false
    }
}

public enum TalkAudio {
    public static func bluetooth(_ portTypes: [String]) -> Bool {
        portTypes.contains { $0.localizedCaseInsensitiveContains("bluetooth") }
    }
    /// Speaker when nothing Bluetooth is plugged in. A headset keeps the call.
    public static func useSpeaker(bluetooth: Bool) -> Bool { !bluetooth }
}

public enum TalkVoice {
    /// OpenAI voices only. A Mac voice falls back to alloy; the key still stays on the Mac.
    public static func realtime(_ picked: String) -> String {
        guard picked.hasPrefix("openai:") else { return "alloy" }
        let name = String(picked.dropFirst("openai:".count))
        return name.isEmpty ? "alloy" : name
    }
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
