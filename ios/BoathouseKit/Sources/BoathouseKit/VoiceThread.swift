import Foundation

/// One NDJSON line from `POST /api/voice/turn`: `{t}` deltas, then `{done, said, handoff, end}` or `{error}`.
public enum VoiceTurnLine: Equatable, Sendable {
    case delta(String)
    case done(said: String?, handoff: Bool, end: Bool)
    case error(String)

    public static func parse(_ line: String) -> VoiceTurnLine? {
        let s = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, let o = try? JSONDecoder().decode(JSONValue.self, from: Data(s.utf8)) else { return nil }
        if let e = o["error"]?.stringValue { return .error(e) }
        if o["done"]?.boolValue == true { return .done(said: o["said"]?.stringValue, handoff: o["handoff"]?.boolValue == true, end: o["end"]?.boolValue == true) }
        if let t = o["t"]?.stringValue { return .delta(t) }
        return nil
    }
}

public struct VoiceTurnResult: Equatable, Sendable {
    public var said: String
    public var handoff: Bool
    public var end: Bool
    public init(said: String, handoff: Bool, end: Bool) { self.said = said; self.handoff = handoff; self.end = end }

    /// Folds a whole turn's lines the way the desktop's `voiceTurn` does. Throws on an `{error}` line.
    public static func fold(_ lines: [VoiceTurnLine]) throws -> VoiceTurnResult {
        var r = VoiceTurnResult(said: "", handoff: false, end: false)
        for l in lines {
            switch l {
            case .delta(let t): r.said += t
            case .done(let said, let h, let e): if let said { r.said = said }; r.handoff = h; r.end = e
            case .error(let m): throw APIError.server(status: 500, message: m)
            }
        }
        return r
    }
}

/// The floating call overlay's thread: only the last few turns, the way the desktop widget caps it.
public enum VoiceThread {
    public static let maxTurns = 4
    /// The tail of the thread starting at the `turns`-th most recent owner line (status lines ride along).
    public static func visible(_ lines: [TalkLine], turns: Int = maxTurns) -> [TalkLine] {
        var seen = 0
        for i in lines.indices.reversed() where lines[i].who == .user {
            seen += 1
            if seen == turns { return Array(lines[i...]) }
        }
        return lines
    }
}

extension BoathouseAPI {
    /// One voice-thread turn. The main chat is not involved unless the server hands real work off.
    /// `barge` marks a turn that began by talking over the bot's spoken reply (the server skips its spoken ack). Omitted when false.
    public static func voiceTurnBody(agentId: String, text: String, barge: Bool) throws -> Data {
        struct Body: Encodable { let agentId: String; let text: String; let barge: Bool? }
        return try JSONEncoder().encode(Body(agentId: agentId, text: text, barge: barge ? true : nil))
    }

    public func voiceTurn(agentId: String, text: String, barge: Bool = false, onDelta: @escaping @Sendable (String) async -> Void = { _ in }) async throws -> VoiceTurnResult {
        let r = try request("POST", "/api/voice/turn", body: Self.voiceTurnBody(agentId: agentId, text: text, barge: barge), timeout: 120)
        let (bytes, resp) = try await streamBytes(r)
        if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            var d = Data(); for try await b in bytes { d.append(b) }
            try Self.check(d, resp)
        }
        var lines: [VoiceTurnLine] = []
        for try await line in bytes.lines {
            guard let l = VoiceTurnLine.parse(line) else { continue }
            if case .delta(let t) = l { await onDelta(t) }
            lines.append(l)
        }
        return try VoiceTurnResult.fold(lines)
    }

    /// Tells the Mac a call is open, so finished main-chat work comes back as a `voice` summary.
    public func voiceLive(agentId: String, on: Bool) async {
        struct Body: Encodable { let agentId: String; let on: Bool }
        let _: JSONValue? = try? await call("POST", "/api/voice/live", body: Body(agentId: agentId, on: on))
    }
}

/// SSE `voice` channel payload: `{type:"summary", agentId, text}`.
public struct VoiceSummary: Decodable, Equatable, Sendable {
    public var type: String
    public var agentId: String
    public var text: String
}
