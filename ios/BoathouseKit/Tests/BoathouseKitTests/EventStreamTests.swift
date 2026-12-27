import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(Darwin)
import Darwin
#else
import Glibc
#endif
import XCTest
@testable import BoathouseKit

// EventStream against a real HTTP server on a loopback port (never 4000): port 0 lets the OS pick a free one. Works on macOS and Linux.

/// A tiny HTTP/1.1 server: one thread per connection, scripted by a handler.
final class TinyServer: @unchecked Sendable {
    struct Request { let index: Int; let since: Int; let at: Date }
    final class Conn: @unchecked Sendable {
        let fd: Int32
        init(_ fd: Int32) { self.fd = fd }
        @discardableResult func write(_ s: String) -> Bool {
            let bytes = Array(s.utf8)
            var off = 0
            while off < bytes.count {
                let n = bytes.withUnsafeBytes { p -> Int in
                    #if canImport(Darwin)
                    return Darwin.send(fd, p.baseAddress! + off, bytes.count - off, 0)
                    #else
                    return Glibc.send(fd, p.baseAddress! + off, bytes.count - off, Int32(MSG_NOSIGNAL))
                    #endif
                }
                if n <= 0 { return false }
                off += n
            }
            return true
        }
        func sseHeaders() { write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nTransfer-Encoding: chunked\r\n\r\n") }
        /// One chunk of the chunked body, like a real SSE server writes it.
        @discardableResult func body(_ s: String) -> Bool { write(String(s.utf8.count, radix: 16) + "\r\n" + s + "\r\n") }
        /// Headers and one heartbeat. With no body yet, URLSession treats a hang-up as a failed request and repeats the GET itself (up to 3 in all), so one try would count as three.
        func open() { sseHeaders(); body("event: ping\ndata: {}\n\n") }
        func status(_ code: Int) { write("HTTP/1.1 \(code) X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n") }
        func frame(_ n: Int) { body("event: entry\ndata: {\"n\":\(n)}\n\n") }
        func close() { shutdown(fd, Int32(SHUT_RDWR)); Foundation.close(fd) }
        /// Blocks until the client hangs up or `seconds` pass; true = the client left.
        func waitForClientToLeave(_ seconds: TimeInterval) -> Bool {
            let end = Date().addingTimeInterval(seconds)
            var b: UInt8 = 0
            while Date() < end {
                let n = recv(fd, &b, 1, Int32(MSG_PEEK | MSG_DONTWAIT))
                if n == 0 { return true }
                if n < 0 && errno != EAGAIN && errno != EWOULDBLOCK { return true }
                Thread.sleep(forTimeInterval: 0.02)
            }
            return false
        }
    }

    private let lock = NSLock()
    private var listenFd: Int32 = -1
    private var conns: [Conn] = []
    private var log: [Request] = []
    let port: UInt16
    private let handler: @Sendable (Request, Conn) -> Void

    init(port: UInt16 = 0, handler: @escaping @Sendable (Request, Conn) -> Void) throws {
        self.handler = handler
        #if canImport(Darwin)
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        #else
        let fd = socket(AF_INET, Int32(SOCK_STREAM.rawValue), 0)
        #endif
        guard fd >= 0 else { throw NSError(domain: "tiny", code: 1) }
        var one: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let ok = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard ok == 0, listen(fd, 16) == 0 else { Foundation.close(fd); throw NSError(domain: "tiny", code: 2) }
        var bound = sockaddr_in(); var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &bound) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
        self.port = UInt16(bigEndian: bound.sin_port)
        listenFd = fd
        Thread.detachNewThread { [weak self] in self?.acceptLoop(fd) }
    }

    var requests: [Request] { lock.lock(); defer { lock.unlock() }; return log }

    func stop() {
        lock.lock()
        let fd = listenFd; listenFd = -1
        let all = conns; conns = []
        lock.unlock()
        if fd >= 0 { shutdown(fd, Int32(SHUT_RDWR)); Foundation.close(fd) }
        all.forEach { $0.close() }
    }

    private func acceptLoop(_ fd: Int32) {
        while true {
            let c = accept(fd, nil, nil)
            if c < 0 { return }
            #if canImport(Darwin)
            var one: Int32 = 1 // a write to a client that already left must fail, not end the whole test run (SIGPIPE)
            setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
            #endif
            Thread.detachNewThread { [weak self] in self?.serve(Conn(c)) }
        }
    }

    private func serve(_ c: Conn) {
        var data = Data(); var buf = [UInt8](repeating: 0, count: 2048)
        while !String(decoding: data, as: UTF8.self).contains("\r\n\r\n") {
            let n = recv(c.fd, &buf, buf.count, 0)
            if n <= 0 { Foundation.close(c.fd); return }
            data.append(contentsOf: buf[0..<n])
        }
        let line = String(decoding: data, as: UTF8.self).split(separator: "\r\n").first.map(String.init) ?? ""
        // The desktop app asks any new local port for its favicon: only the stream under test may count.
        guard line.hasPrefix("GET /events") else { c.close(); return }
        let since = line.range(of: "since=").flatMap { Int(line[$0.upperBound...].prefix { $0.isNumber }) } ?? 0
        lock.lock()
        let req = Request(index: log.count, since: since, at: Date())
        log.append(req); conns.append(c)
        lock.unlock()
        handler(req, c)
    }
}

private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var _frames: [Int] = [], _states: [(EventStream.State, Date)] = []
    var frames: [Int] { lock.lock(); defer { lock.unlock() }; return _frames }
    var states: [(EventStream.State, Date)] { lock.lock(); defer { lock.unlock() }; return _states }
    var last: Int { frames.last ?? 0 }
    func event(_ e: SSEEvent) {
        guard e.event == "entry", let d = try? JSONSerialization.jsonObject(with: Data(e.data.utf8)) as? [String: Int], let n = d["n"] else { return }
        lock.lock(); _frames.append(n); lock.unlock()
    }
    func state(_ s: EventStream.State) { lock.lock(); _states.append((s, Date())); lock.unlock() }
    func times(_ s: EventStream.State) -> [Date] { states.filter { $0.0 == s }.map(\.1) }
}

/// The backoff steps a stream asked for, with the wait each one got.
private final class Waits: @unchecked Sendable {
    private let lock = NSLock()
    private var _asked: [(step: Int, wait: TimeInterval)] = []
    var asked: [(step: Int, wait: TimeInterval)] { lock.lock(); defer { lock.unlock() }; return _asked }
    func add(_ step: Int, _ wait: TimeInterval) { lock.lock(); _asked.append((step, wait)); lock.unlock() }
}

/// One GET /events over a real URLSession, streamed byte by byte, mapped like `BoathouseAPI.openEvents` (401 -> unauthorized).
private final class Fetch: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var head: CheckedContinuation<Int, Error>?
    private var body: EventStream.ByteSource.Continuation?
    private var session: URLSession?
    private var task: URLSessionDataTask?

    static func open(port: UInt16, since: Int) async throws -> EventStream.ByteSource {
        let f = Fetch()
        var r = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/events?since=\(since)")!)
        r.timeoutInterval = 60
        let stream = EventStream.ByteSource { c in
            f.body = c
            c.onTermination = { _ in f.cancel() }
        }
        let s = URLSession(configuration: .ephemeral, delegate: f, delegateQueue: nil)
        f.session = s
        let status: Int = try await withCheckedThrowingContinuation { k in
            f.lock.lock(); f.head = k; f.lock.unlock()
            let t = s.dataTask(with: r); f.task = t; t.resume()
        }
        if status == 401 { f.cancel(); throw APIError.unauthorized }
        if !(200..<300).contains(status) { f.cancel(); throw APIError.server(status: status, message: "x") }
        return stream
    }
    func cancel() { task?.cancel(); session?.invalidateAndCancel() }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        lock.lock(); let h = head; head = nil; lock.unlock()
        h?.resume(returning: (response as? HTTPURLResponse)?.statusCode ?? 0)
        completionHandler(.allow)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { for b in data { body?.yield(b) } }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock(); let h = head; head = nil; lock.unlock()
        h?.resume(throwing: APIError.transport(error?.localizedDescription ?? "closed")) // never got a response
        if let error { body?.finish(throwing: error) } else { body?.finish() }
    }
}

final class EventStreamTests: XCTestCase {
    private func stream(_ port: @escaping @Sendable () -> UInt16, _ rec: Recorder, stall: TimeInterval = 35, stallCheck: TimeInterval = 5, stableAfter: TimeInterval = 10, base: Double = 0.1, cap: Double = 0.8, waits: Waits? = nil) -> EventStream {
        EventStream(stallSeconds: stall, stallCheckSeconds: stallCheck, stableAfter: stableAfter,
                    backoff: { step in // the real formula (doubling + up to 30% jitter), just smaller
                        let wait = Backoff.delay(attempt: step, base: base, cap: cap)
                        waits?.add(step, wait)
                        return wait
                    },
                    open: { since, _ in try await Fetch.open(port: port(), since: since) },
                    since: { rec.last }, onEvent: rec.event, onState: rec.state)
    }
    private func eventually(_ seconds: TimeInterval, _ cond: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end { if cond() { return true }; try? await Task.sleep(nanoseconds: 20_000_000) }
        return cond()
    }

    // (1) The server hangs up: reconnect after a backoff gap, resume from the last frame, nothing lost or repeated.
    func testReconnectsAfterServerClosesAndResumesWithSince() async throws {
        let srv = try TinyServer { req, c in
            c.sseHeaders()
            if req.index == 0 { [1, 2, 3].forEach(c.frame); Thread.sleep(forTimeInterval: 0.1); c.close() }
            else { [4, 5].forEach(c.frame); _ = c.waitForClientToLeave(10) }
        }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec); es.start(); defer { es.stop() }
        let got = await eventually(5) { rec.frames.count >= 5 }
        XCTAssertTrue(got, "frames: \(rec.frames)")
        XCTAssertEqual(rec.frames, [1, 2, 3, 4, 5], "no frame lost, none repeated")
        XCTAssertEqual(srv.requests.map(\.since), [0, 3], "the second connect resumes from the last frame")
        let gap = srv.requests[1].at.timeIntervalSince(srv.requests[0].at)
        XCTAssertGreaterThanOrEqual(gap, 0.1 + 0.1 - 0.02, "waited the backoff (base 0.1 s) after the 0.1 s the first stream lived")
    }

    func testBackoffGrowsWhileTheServerHangsUpAtOnce() async throws {
        let srv = try TinyServer { _, c in c.open(); c.close() } // answers 200 and hangs up
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let waits = Waits()
        let es = stream({ port }, rec, base: 0.1, cap: 0.4, waits: waits); es.start(); defer { es.stop() }
        _ = await eventually(10) { srv.requests.count >= 5 }
        let t = srv.requests.map(\.at)
        let asked = waits.asked
        guard t.count >= 5, asked.count >= 4 else { return XCTFail("only \(t.count) connects, \(asked.count) waits") }
        XCTAssertEqual(asked.prefix(4).map { $0.step }, [0, 1, 2, 3], "every hang-up moves one backoff step on")
        XCTAssertLessThan(asked[0].wait, 0.2, "first retry after ~base")
        XCTAssertGreaterThan(asked[2].wait, 0.3, "later retries wait longer")
        // Only a lower bound on the clock: a slow machine connects late, never early.
        let gaps = zip(t.dropFirst(), t).map { $0.timeIntervalSince($1) }
        for (gap, a) in zip(gaps.prefix(4), asked) { XCTAssertGreaterThanOrEqual(gap, a.wait - 0.02, "step \(a.step) really waited: \(gaps)") }
    }

    // (2) Half-open: the server stops talking but keeps the socket. The watchdog notices and reconnects.
    func testStallWatchdogReconnectsASilentServer() async throws {
        let srv = try TinyServer { req, c in
            c.sseHeaders(); c.frame(req.index * 10 + 1)
            _ = c.waitForClientToLeave(15) // silent: no frames, no heartbeat
        }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec, stall: 0.5, stallCheck: 0.1); es.start(); defer { es.stop() }
        let ok = await eventually(6) { srv.requests.count >= 2 }
        XCTAssertTrue(ok)
        let gap = srv.requests[1].at.timeIntervalSince(srv.requests[0].at)
        XCTAssertGreaterThanOrEqual(gap, 0.5, "not before the stall limit")
        XCTAssertLessThan(gap, 2.5, "soon after it (limit + check + backoff)")
        XCTAssertTrue(rec.states.contains { $0.0 == .disconnected })
    }

    func testHeartbeatsKeepAQuietStreamAlive() async throws {
        let srv = try TinyServer { _, c in
            c.sseHeaders()
            for _ in 0..<20 { c.body("event: ping\ndata: {}\n\n"); Thread.sleep(forTimeInterval: 0.1) }
            _ = c.waitForClientToLeave(5)
        }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec, stall: 1, stallCheck: 0.1); es.start(); defer { es.stop() } // ten pings per limit: one late ping is not a stall
        try await Task.sleep(nanoseconds: 1_500_000_000)
        XCTAssertEqual(srv.requests.count, 1, "pings count as life: no needless reconnect")
    }

    // (3) Server down, then back: it keeps trying, connects within one backoff step of the server returning,
    // and a connection that held long enough resets the backoff.
    func testServerDownThenBackReconnectsWithinOneBackoffStepAndBackoffResets() async throws {
        let first = try TinyServer { _, _ in }
        let port = first.port
        first.stop() // nothing listens now: connection refused
        let rec = Recorder()
        let waits = Waits()
        // At least 2 s from how long either connection below lives: a busy machine can notice that one opened or closed more than a second late.
        let es = stream({ port }, rec, stableAfter: 2, base: 0.1, cap: 0.4, waits: waits); es.start(); defer { es.stop() }
        let trying = await eventually(10) { rec.times(.connecting).count >= 3 }
        XCTAssertTrue(trying, "keeps trying while down")
        XCTAssertFalse(rec.states.contains { $0.0 == .connected })

        let back = Date()
        let srv = try TinyServer(port: port) { req, c in
            c.open()
            if req.index == 1 { Thread.sleep(forTimeInterval: 5); c.close() }   // held past stableAfter, then drops
            else if req.index == 0 { c.close() }                                 // a quick hang-up: backoff grows
            else { _ = c.waitForClientToLeave(10) }
        }
        defer { srv.stop() }
        let up = await eventually(10) { rec.states.contains { $0.0 == .connected } }
        XCTAssertTrue(up)
        guard let connectedAt = rec.times(.connected).first else { return }
        XCTAssertTrue(waits.asked.allSatisfy { $0.wait <= 0.4 * 1.3 }, "no wait is longer than one capped step: \(waits.asked)")
        XCTAssertLessThan(connectedAt.timeIntervalSince(back), 0.4 * 1.3 + 2, "within one backoff step (cap 0.4 s + jitter) of the server returning, plus slack for a busy machine")
        // request 0 hung up at once (attempt 1), request 1 held 5 s (> stableAfter 2): the wait after it is the base again.
        _ = await eventually(20) { srv.requests.count >= 3 }
        XCTAssertGreaterThanOrEqual(srv.requests.count, 3)
        XCTAssertEqual(waits.asked.last?.step, 0, "backoff was reset by the stable connection: \(waits.asked)") // request 2 stays open, so its wait is the last one
        XCTAssertGreaterThan(waits.asked.dropLast().last?.step ?? 0, 0, "and had grown before it")
    }

    // (4) A path change or foreground trigger does not wait out the backoff or the watchdog.
    func testReconnectNowSkipsTheBackoffWait() async throws {
        let srv = try TinyServer { _, c in c.open(); c.close() }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec, base: 30, cap: 30); es.start(); defer { es.stop() } // would wait 30 s
        _ = await eventually(3) { srv.requests.count >= 1 }
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertEqual(srv.requests.count, 1, "waiting out a long backoff")
        let t = Date(); es.reconnectNow()
        let ok = await eventually(10) { srv.requests.count >= 2 }
        guard ok else { return XCTFail("no reconnect within 10 s of the 30 s backoff") }
        XCTAssertLessThan(srv.requests[1].at.timeIntervalSince(t), 10, "did not wait out the 30 s")
    }

    func testReconnectNowReplacesALiveSocketAndKeepsTheCursor() async throws {
        let srv = try TinyServer { req, c in
            c.sseHeaders(); c.frame(req.index + 1)
            _ = c.waitForClientToLeave(10)
        }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec); es.start(); defer { es.stop() }
        _ = await eventually(3) { rec.frames == [1] }
        es.reconnectNow() // e.g. Wi-Fi to cellular
        let ok = await eventually(3) { rec.frames == [1, 2] }
        XCTAssertTrue(ok, "\(rec.frames)")
        XCTAssertEqual(srv.requests.map(\.since), [0, 1])
    }

    // (5) 401: stop, report unauthorized, do not retry.
    func testUnauthorizedDoesNotHotLoop() async throws {
        let srv = try TinyServer { _, c in c.status(401) }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec, base: 0.05, cap: 0.05); es.start(); defer { es.stop() }
        let ok = await eventually(3) { rec.states.contains { $0.0 == .unauthorized } }
        XCTAssertTrue(ok)
        try await Task.sleep(nanoseconds: 1_000_000_000)
        XCTAssertEqual(srv.requests.count, 1, "one request, no retries")
        XCTAssertEqual(rec.times(.connecting).count, 1)
    }

    func testStopEndsEverythingAndDoesNotRestartOnItsOwn() async throws {
        let srv = try TinyServer { _, c in c.open(); c.close() }
        defer { srv.stop() }
        let rec = Recorder(); let port = srv.port
        let es = stream({ port }, rec); es.start()
        _ = await eventually(2) { srv.requests.count >= 1 }
        es.stop()
        let n = srv.requests.count
        try await Task.sleep(nanoseconds: 800_000_000)
        XCTAssertLessThanOrEqual(srv.requests.count, n + 1)
        let after = srv.requests.count
        try await Task.sleep(nanoseconds: 600_000_000)
        XCTAssertEqual(srv.requests.count, after, "stopped means stopped")
    }
}
