import AVFoundation
import Foundation

/// 16 kHz mono PCM16 from whatever the mic tap delivers. Used on the audio thread only.
public final class Pcm16k: @unchecked Sendable {
    private var conv: AVAudioConverter?
    private var from: AVAudioFormat?
    private let out = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    public init() {}
    public func convert(_ b: AVAudioPCMBuffer) -> Data? {
        if from != b.format { from = b.format; conv = AVAudioConverter(from: b.format, to: out) }
        guard let conv, b.frameLength > 0 else { return nil }
        let cap = AVAudioFrameCount(Double(b.frameLength) * 16000 / b.format.sampleRate) + 32
        guard let o = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: cap) else { return nil }
        var fed = false
        var err: NSError?
        conv.convert(to: o, error: &err) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true; status.pointee = .haveData; return b
        }
        guard err == nil, o.frameLength > 0, let p = o.int16ChannelData?[0] else { return nil }
        return Data(bytes: p, count: Int(o.frameLength) * 2)
    }
}

/// gpt-live-transcribe through the paired server's `/api/voice/live/ws` (desktop: `lib/talk/liveStt.ts`).
/// The owner token rides as the `bearer.<token>` subprotocol, never in the URL. Audio is 16 kHz PCM16; the caller
/// decides the end of turn and calls `commit`. Every failure returns nil so the caller falls back to on-device speech.
@MainActor
public final class LiveTranscriber {
    public private(set) var up = false
    public private(set) var text = ""
    public var onDelta: (String) -> Void = { _ in }
    public var onFailed: () -> Void = {}
    private var dead = false
    private var streaming = false
    private var sent = 0
    private let ws: URLSessionWebSocketTask
    private var waiting: CheckedContinuation<String?, Never>?
    private var timer: Task<Void, Never>?

    nonisolated public static func url(base: URL, agentId: String) -> URL? {
        guard PairingInput.isAllowed(base), var c = URLComponents(url: base.appendingPathComponent("api/voice/live/ws"), resolvingAgainstBaseURL: false) else { return nil }
        c.scheme = c.scheme?.lowercased() == "https" ? "wss" : "ws"
        c.queryItems = [URLQueryItem(name: "agentId", value: agentId)]
        return c.url
    }

    public init?(base: URL, token: String, agentId: String) {
        guard !token.isEmpty, let u = Self.url(base: base, agentId: agentId) else { return nil }
        ws = URLSession.shared.webSocketTask(with: u, protocols: ["bearer.\(token)"])
        ws.resume()
        receive()
    }

    private func receive() {
        ws.receive { [weak self] r in
            Task { @MainActor in
                guard let self, !self.dead else { return }
                switch r {
                case .failure: self.die()
                case .success(let m):
                    if case .string(let s) = m, let msg = LiveSttMessage.parse(s) { self.handle(msg) }
                    if !self.dead { self.receive() }
                }
            }
        }
    }

    private func handle(_ m: LiveSttMessage) {
        switch m {
        case .ready: up = true
        case .delta(let d): text += d; onDelta(text)
        case .final(let t): settle(t)
        case .turnError: settle(nil)
        case .error: die()
        }
    }

    private func settle(_ t: String?) { timer?.cancel(); timer = nil; let w = waiting; waiting = nil; w?.resume(returning: t) }

    private func die() {
        guard !dead else { return }
        dead = true; up = false; streaming = false
        settle(nil)
        ws.cancel(with: .goingAway, reason: nil)
        onFailed()
    }

    private func control(_ type: String) { ws.send(.string("{\"type\":\"\(type)\"}")) { _ in } }

    /// Speech may begin: drop anything buffered and stream from here.
    public func begin() {
        guard up, !dead else { return }
        control("clear")
        streaming = true; sent = 0; text = ""
    }

    public func push(_ pcm: Data) {
        if !streaming { begin() } // the first audio of a turn starts the stream (once the socket says ready)
        guard streaming, up, !dead else { return }
        sent += pcm.count / 2
        ws.send(.data(pcm)) { _ in }
    }

    /// End of turn: the final transcript, or nil (too little audio, error, timeout) so the caller falls back.
    public func commit(timeout: Duration = .seconds(4)) async -> String? {
        guard up, !dead, streaming else { return nil }
        streaming = false
        guard sent >= 1600 else { return nil }
        settle(nil)
        control("commit")
        return await withCheckedContinuation { c in
            waiting = c
            timer = Task { [weak self] in
                try? await Task.sleep(for: timeout)
                if !Task.isCancelled { self?.settle(nil) }
            }
        }
    }

    /// Throw away what streamed (echo, a blip, or the turn moved to on-device speech).
    public func discard() {
        guard streaming else { return }
        streaming = false; text = ""
        if !dead { control("clear") }
    }

    public func close() {
        guard !dead else { return }
        dead = true; up = false; streaming = false
        settle(nil)
        ws.cancel(with: .normalClosure, reason: nil)
    }
}
