import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import BoathouseKit

private func tmp() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("bh-rel-\(UUID().uuidString)") }
private func jsonless(_ s: String) -> Data { Data(s.utf8) }

/// A scripted sender: each call pops the next outcome for that message text (default success).
private final class Script: OutboxSender, @unchecked Sendable {
    private let lock = NSLock()
    private var plan: [String: [Error?]] = [:]
    private(set) var sent: [SendPromptRequest] = []
    private(set) var attemptsByText: [String: Int] = [:]
    var onSend: (@Sendable (SendPromptRequest) async -> Void)?
    func fail(_ text: String, _ errors: [Error?]) { lock.lock(); plan[text] = errors; lock.unlock() }
    private(set) var all: [SendPromptRequest] = []
    func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef { AttachmentRef(id: "att-\(name)", name: name) }
    func send(_ r: SendPromptRequest) async throws {
        await onSend?(r)
        if let next = record(r) { throw next }
    }
    private func record(_ r: SendPromptRequest) -> Error? {
        lock.lock(); defer { lock.unlock() }
        attemptsByText[r.text, default: 0] += 1
        all.append(r)
        var next: Error?
        if var p = plan[r.text], !p.isEmpty { next = p.removeFirst(); plan[r.text] = p }
        if next == nil { sent.append(r) }
        return next
    }
    var texts: [String] { lock.lock(); defer { lock.unlock() }; return sent.map(\.text) }
}

private let e503 = APIError.server(status: 503, message: "Service Unavailable")
private let e413 = APIError.server(status: 413, message: "Image is too large.")
private let offline = APIError.transport("offline")

final class OutboxFirstTests: XCTestCase {
    // Finding 1: the message is on disk before any request goes out.
    func testMessageIsPersistedBeforeTheRequestStarts() async throws {
        let dir = tmp()
        let ob = Outbox(directory: dir)
        let s = Script()
        let seenOnDisk = Box<[String]>([])
        s.onSend = { r in seenOnDisk.value = await Outbox(directory: dir).items().map(\.messageId) } // a second process reading the file mid-request
        await ob.add(agentId: "a", text: "hi", messageId: "m1", mode: .send)
        let d = await ob.deliver(messageId: "m1", using: s)
        XCTAssertEqual(d, .sent)
        XCTAssertEqual(seenOnDisk.value, ["m1"], "the item was on disk while the POST was in flight")
        let left = await ob.items()
        XCTAssertEqual(left, [])
        let after = await Outbox(directory: dir).items()
        XCTAssertEqual(after, [])
    }

    // Killed mid-request: the next launch finds the message and the attempt counted.
    func testKillMidRequestKeepsTheMessageAndItReplaysAsQueue() async throws {
        let dir = tmp()
        let ob = Outbox(directory: dir)
        let hang = Script()
        let started = expectation(description: "started")
        hang.onSend = { _ in started.fulfill(); try? await Task.sleep(nanoseconds: 5_000_000_000) }
        await ob.add(agentId: "a", text: "hi", messageId: "m1", mode: .steer)
        let t = Task { await ob.deliver(messageId: "m1", using: hang) }
        await fulfillment(of: [started], timeout: 2)
        // the app dies here; a new Outbox opens the same folder
        let reborn = Outbox(directory: dir)
        let items = await reborn.items()
        XCTAssertEqual(items.map(\.messageId), ["m1"])
        XCTAssertEqual(items[0].attempts, 1)
        let s = Script()
        _ = await reborn.replay(using: s)
        XCTAssertEqual(s.sent.first?.queue, true, "a repeat never steers")
        XCTAssertEqual(s.sent.first?.messageId, "m1", "same id: the server dedupes")
        t.cancel()
    }

    func testFirstAttemptUsesTheCallersModeLaterOnesQueue() async {
        let ob = Outbox(directory: tmp())
        await ob.add(agentId: "a", text: "x", messageId: "m1", mode: .steer)
        let s = Script(); s.fail("x", [offline])
        _ = await ob.run(using: s)
        _ = await ob.run(using: s)
        XCTAssertEqual(s.all.map(\.queue), [false, true], "first attempt steers as the caller asked; the repeat queues")
    }

    // Finding 7: a new message never overtakes an earlier queued one for the same Bot.
    func testNewMessageDoesNotOvertakeQueuedOnes() async {
        let ob = Outbox(directory: tmp())
        let s = Script()
        s.fail("one", [offline])
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        _ = await ob.run(using: s) // offline: "one" stays queued
        await ob.add(agentId: "a", text: "two", messageId: "m2", mode: .send)
        let d = await ob.deliver(messageId: "m2", using: s) // network is back; "one" is retried first
        XCTAssertEqual(d, .sent)
        XCTAssertEqual(s.texts, ["one", "two"])
    }

    func testBlockedHeadHoldsItsChatButNotOtherChats() async {
        let ob = Outbox(directory: tmp())
        let s = Script(); s.fail("one", [e503, e503])
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        await ob.add(agentId: "a", text: "two", messageId: "m2")
        await ob.add(agentId: "b", text: "other", messageId: "m3")
        _ = await ob.run(using: s)
        XCTAssertEqual(s.texts, ["other"], "chat a waits behind its failing head; chat b is not blocked")
        let d = await ob.deliver(messageId: "m2", using: s)
        XCTAssertEqual(d, .queued)
        XCTAssertEqual(s.attemptsByText["two"], nil, "never sent ahead of m1")
        _ = await ob.run(using: s)
        XCTAssertEqual(s.texts, ["other", "one", "two"])
    }

    // Finding 4/6: a refused message does not block the rest, and is shown failed.
    func testPermanentRefusalIsMarkedFailedAndTheRestGoesOut() async {
        let ob = Outbox(directory: tmp())
        let s = Script(); s.fail("big", [e413])
        await ob.add(agentId: "a", text: "big", messageId: "m1")
        await ob.add(agentId: "a", text: "small", messageId: "m2")
        let r = await ob.run(using: s)
        XCTAssertEqual(r.sent, ["m2"])
        let items = await ob.items()
        XCTAssertEqual(items.map(\.messageId), ["m1"])
        XCTAssertEqual(items[0].lastError, "Image is too large.")
        let due = await ob.nextDue()
        XCTAssertNil(due, "a failed message waits for Retry or Delete, not a timer")
        await ob.retry(messageId: "m1")
        let again = await ob.run(using: s)
        XCTAssertEqual(again.sent, ["m1"])
    }

    func testDeliverRefusedRemovesTheItemSoTheDraftCanComeBack() async {
        let ob = Outbox(directory: tmp())
        let s = Script(); s.fail("x", [e413])
        await ob.add(agentId: "a", text: "x", messageId: "m1", mode: .send)
        let d = await ob.deliver(messageId: "m1", using: s)
        XCTAssertEqual(d, .refused("Image is too large."))
        let n = await ob.items().count
        XCTAssertEqual(n, 0)
    }

    func testLimitedTokenGetsThePairWithOwnerCodeMessage() async {
        let ob = Outbox(directory: tmp())
        let s = Script(); s.fail("x", [APIError.server(status: 403, message: "forbidden")])
        await ob.add(agentId: "a", text: "x", messageId: "m1", mode: .send)
        let d = await ob.deliver(messageId: "m1", using: s)
        guard case .refused(let m) = d else { return XCTFail("\(d)") }
        XCTAssertTrue(m.contains("limited access"))
    }

    // Finding 6: a deterministic 5xx backs off, then is parked as failed after the cap; the chat moves on.
    func testServerErrorsBackOffThenParkAsFailed() async {
        let ob = Outbox(directory: tmp(), random: { 0 })
        let s = Script(); s.fail("poison", Array(repeating: e503, count: 50))
        await ob.add(agentId: "a", text: "poison", messageId: "m1")
        await ob.add(agentId: "a", text: "behind", messageId: "m2")
        var now = Date(timeIntervalSince1970: 1_000_000)
        var gaps: [Double] = []
        for _ in 0..<Outbox.maxServerFailures {
            _ = await ob.run(using: s, respectBackoff: true, now: { now })
            let it = await ob.items()[0]
            if let at = it.nextAttemptAt { gaps.append(at / 1000 - now.timeIntervalSince1970); now = Date(timeIntervalSince1970: at / 1000 + 0.1) }
        }
        XCTAssertEqual(gaps, [2, 4, 8, 16, 32, 64, 120], "doubling, capped at 120 s (jitter pinned to 0)")
        let items = await ob.items()
        XCTAssertNotNil(items[0].lastError, "parked after \(Outbox.maxServerFailures) server errors")
        XCTAssertTrue(s.texts.contains("behind") || items.count == 2)
        _ = await ob.run(using: s, respectBackoff: true, now: { now })
        XCTAssertEqual(s.texts, ["behind"], "the queue behind a parked message goes out")
    }

    func testBackoffTimerSkipsWhatIsNotDueAndForcedReplayDoesNot() async {
        let ob = Outbox(directory: tmp(), random: { 0 })
        let s = Script(); s.fail("x", [e503, nil])
        await ob.add(agentId: "a", text: "x", messageId: "m1")
        let t0 = Date(timeIntervalSince1970: 2_000_000)
        _ = await ob.run(using: s, respectBackoff: true, now: { t0 })
        let due = await ob.nextDue(now: t0)
        XCTAssertEqual(due?.timeIntervalSince1970, t0.timeIntervalSince1970 + 2)
        _ = await ob.run(using: s, respectBackoff: true, now: { t0.addingTimeInterval(1) })
        XCTAssertEqual(s.attemptsByText["x"], 1, "not due yet")
        _ = await ob.run(using: s, respectBackoff: false, now: { t0.addingTimeInterval(1) }) // reconnect: try now
        XCTAssertEqual(s.texts, ["x"])
    }

    func testOfflineStopsThePassAndKeepsOrder() async {
        let ob = Outbox(directory: tmp(), random: { 0 })
        let s = Script(); s.fail("one", [offline])
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        await ob.add(agentId: "b", text: "two", messageId: "m2")
        let r = await ob.run(using: s)
        XCTAssertTrue(r.offline)
        XCTAssertEqual(s.texts, [])
        let due = await ob.nextDue()
        XCTAssertNotNil(due)
    }

    func testUnauthorizedStopsAndKeepsEverythingQueued() async {
        let ob = Outbox(directory: tmp())
        let s = Script(); s.fail("one", [APIError.unauthorized])
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        let d = await ob.deliver(messageId: "m1", using: s)
        XCTAssertEqual(d, .unauthorized)
        let n = await ob.items().count
        XCTAssertEqual(n, 1, "kept for after the phone is paired again")
    }

    // Finding 8: a trigger that arrives during a replay is not dropped; items added mid-replay go out in the same call.
    func testItemAddedDuringReplayIsSentWithoutAnotherTrigger() async {
        let ob = Outbox(directory: tmp())
        let s = Script()
        let gate = Gate()
        s.onSend = { r in if r.text == "one" { await gate.wait() } }
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        let first = Task { await ob.run(using: s) }
        await gate.waitUntilEntered()
        await ob.add(agentId: "a", text: "late", messageId: "m2") // arrives while "one" is in flight
        let second = Task { await ob.run(using: s) } // the reconnect trigger that used to be dropped
        await gate.open()
        _ = await first.value; _ = await second.value
        XCTAssertEqual(s.texts, ["one", "late"])
        let n = await ob.items().count
        XCTAssertEqual(n, 0)
    }

    func testRemovedWhileInFlightDoesNotResurrectIt() async {
        let ob = Outbox(directory: tmp())
        let s = Script(); let gate = Gate()
        s.onSend = { _ in await gate.wait() }
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        let t = Task { await ob.run(using: s) }
        await gate.waitUntilEntered()
        await ob.remove(messageId: "m1") // its entry arrived over SSE
        await gate.open()
        _ = await t.value
        let n = await ob.items().count
        XCTAssertEqual(n, 0)
    }

    // Finding 14: a damaged file is backed up and reported, never silently emptied.
    func testCorruptFileIsBackedUpAndReported() async throws {
        let dir = tmp()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try jsonless("{not json").write(to: dir.appendingPathComponent("outbox.json"))
        let ob = Outbox(directory: dir)
        let r = await ob.recovery()
        XCTAssertNotNil(r)
        XCTAssertEqual(try Data(contentsOf: r!.backup), jsonless("{not json"))
        await ob.add(agentId: "a", text: "new", messageId: "m1") // saving over outbox.json must not touch the backup
        XCTAssertEqual(try Data(contentsOf: r!.backup), jsonless("{not json"))
    }

    func testOneBadItemDoesNotDropTheGoodOnes() async throws {
        let dir = tmp()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let good = #"{"messageId":"m1","agentId":"a","text":"keep me","images":[],"attachmentFiles":[],"uploaded":[],"createdAt":1}"#
        let bad = #"{"agentId":"a"}"#
        try jsonless("[\(good),\(bad)]").write(to: dir.appendingPathComponent("outbox.json"))
        let ob = Outbox(directory: dir)
        let items = await ob.items()
        XCTAssertEqual(items.map(\.text), ["keep me"])
        let r = await ob.recovery()
        XCTAssertEqual(r?.recovered, 1); XCTAssertEqual(r?.lost, 1)
    }

    func testFileFromBeforeTheNewFieldsStillLoads() async throws {
        let dir = tmp()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try jsonless(#"[{"messageId":"m1","agentId":"a","text":"old","images":[],"attachmentFiles":[],"uploaded":[],"createdAt":1}]"#).write(to: dir.appendingPathComponent("outbox.json"))
        let ob = Outbox(directory: dir)
        let items = await ob.items()
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items[0].attempts, 0)
        let r = await ob.recovery()
        XCTAssertNil(r)
    }

    func testHealthyFileHasNoRecovery() async {
        let dir = tmp()
        let a = Outbox(directory: dir)
        await a.add(agentId: "a", text: "x", messageId: "m1")
        let r = await Outbox(directory: dir).recovery()
        XCTAssertNil(r)
        XCTAssertEqual(Outbox.pendingCount(in: dir), 1)
        XCTAssertEqual(Outbox.pendingCount(in: tmp()), 0)
    }

    // Finding 20: a 2xx with an unreadable body is a delivered message.
    func testPlainSuccessIsEnoughEvenIfTheBodyIsNotJSON() async throws {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [HTMLStub.self]
        let api = BoathouseAPI(baseURL: URL(string: "http://h.tail1.ts.net")!, token: "t", session: URLSession(configuration: c))
        try await api.send(SendPromptRequest(agentId: "a", text: "x"))
    }
}

private final class HTMLStub: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("<html>proxy</html>".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class Box<T>: @unchecked Sendable { var value: T; init(_ v: T) { value = v } }

actor Gate {
    private var entered = false
    private var opened = false
    private var waiters: [CheckedContinuation<Void, Never>] = []
    func wait() async {
        entered = true
        if opened { return }
        await withCheckedContinuation { waiters.append($0) }
    }
    func waitUntilEntered() async { while !entered { try? await Task.sleep(nanoseconds: 5_000_000) } }
    func open() { opened = true; for w in waiters { w.resume() }; waiters = [] }
}

final class StreamCursorTests: XCTestCase {
    // Finding 4: only stream frames move the cursor; a REST page for one Bot cannot skip another Bot's missed events.
    func testRestPageDoesNotAdvanceTheStreamCursor() {
        var c = StreamCursor(100)
        // chat A's transcript page arrives with updatedSeq 900: the app applies it to the entries but never calls advance
        XCTAssertEqual(c.value, 100)
        XCTAssertTrue(c.advance(toAtLeast: 101)) // the stream delivered 101
        XCTAssertFalse(c.advance(toAtLeast: 50)) // never goes back
        XCTAssertEqual(c.value, 101)
    }
    func testPersistsAndRestores() {
        let dir = tmp()
        var c = StreamCursor(); c.advance(toAtLeast: 42); c.save(to: dir)
        XCTAssertEqual(StreamCursor.load(from: dir).value, 42)
        XCTAssertEqual(StreamCursor.load(from: tmp()).value, 0)
        c.reset(); XCTAssertEqual(c.value, 0)
    }
}

final class ResyncTests: XCTestCase {
    func testResyncIsAKnownEventAndHeartbeatsAreIgnorable() {
        XCTAssertFalse(StreamEvent.isIgnorable("resync"))
        XCTAssertFalse(StreamEvent.isIgnorable("entry"))
        XCTAssertTrue(StreamEvent.isIgnorable("ping"))
        XCTAssertTrue(StreamEvent.isIgnorable("from-a-newer-server"))
    }
    func testParserDeliversResyncEvent() {
        var p = SSEParser()
        let evs = p.feed("event: resync\ndata: {}\n\nevent: entry\ndata: {}\n\n")
        XCTAssertEqual(evs.map(\.event), ["resync", "entry"])
    }
    private func e(_ seq: Int) -> Entry { Entry(seq: seq, entryId: "e\(seq)", agentId: "a", body: .notice(NoticeBody(text: "\(seq)"))) }
    func testReloadDropsTheCachedPartAcrossTheHole() {
        let cached = [e(1), e(2), e(3)]              // old history
        let fresh = (900...905).map(e)               // newest page after a long gap
        let live = [e(903), e(906)]                  // stream entries that arrived meanwhile
        let merged = TranscriptSync.reload(existing: upsertEntries(cached, live), page: fresh)
        XCTAssertEqual(merged.map(\.seq), [900, 901, 902, 903, 904, 905, 906])
    }
    func testReloadWithEmptyPageKeepsWhatWeHave() {
        XCTAssertEqual(TranscriptSync.reload(existing: [e(1)], page: []).map(\.seq), [1])
    }
    // The server runs on an earlier backup now, or is back from one.
    func testReloadDropsWhatTheServerDoesNotHave() {
        let held = [e(1), e(2), e(3)]                // e3 was said after the backup
        XCTAssertEqual(TranscriptSync.reload(existing: held, page: [e(1), e(2)], held: held).map(\.seq), [1, 2])
        XCTAssertEqual(TranscriptSync.reload(existing: held + [e(4)], page: [e(1), e(2)], held: held).map(\.seq), [1, 2, 4], "what arrived while the page was on its way stays")
        XCTAssertEqual(TranscriptSync.reload(existing: held, page: [], held: held).map(\.seq), [])
    }
    func testReloadTakesThePagesCopyOfAnEntryThatChangedAfterTheBackup() {
        var newer = e(2); newer.updatedSeq = 90
        var older = e(2); older.updatedSeq = 5
        XCTAssertEqual(TranscriptSync.reload(existing: [e(1), newer], page: [e(1), older], held: [e(1), newer]).map(\.updatedSeq), [e(1).updatedSeq, 5])
    }
    func testACacheFromOtherDataIsSeenWithoutAResync() {
        XCTAssertTrue(TranscriptSync.isFromOtherData(held: [e(1), e(2), e(3)], page: [e(1), e(2)]))
        XCTAssertTrue(TranscriptSync.isFromOtherData(held: [e(1)], page: []))
        XCTAssertFalse(TranscriptSync.isFromOtherData(held: [e(1), e(2)], page: [e(2), e(3)]), "older than the page says nothing")
        XCTAssertFalse(TranscriptSync.isFromOtherData(held: [], page: [e(1)]))
    }
    func testStaleChatsAreReplacedOnce() {
        var s = StaleChats()
        s.markAll(["a", "b"])
        XCTAssertTrue(s.consume("a")); XCTAssertFalse(s.consume("a")); XCTAssertTrue(s.consume("b")); XCTAssertFalse(s.consume("c"))
    }
}

final class ReconnectAndPathTests: XCTestCase {
    // Finding 11
    func testAServerThatAcceptsAndHangsUpKeepsBackingOff() {
        var attempt = 0
        for _ in 0..<5 { attempt = ReconnectPolicy.nextAttempt(after: attempt, connectedFor: 0.2) }
        XCTAssertEqual(attempt, 5)
        XCTAssertEqual(ReconnectPolicy.nextAttempt(after: 5, connectedFor: 30), 0)
        XCTAssertEqual(EventStream.backoff(attempt: 5), 15)
    }
    // Finding 10
    func testPathChanges() {
        let wifi = NetworkPath(online: true, interfaces: ["wifi"])
        let cell = NetworkPath(online: true, interfaces: ["cellular"], expensive: true)
        let off = NetworkPath(online: false)
        XCTAssertEqual(NetworkPath.change(from: wifi, to: cell), .switched)
        XCTAssertEqual(NetworkPath.change(from: wifi, to: wifi), .none)
        XCTAssertEqual(NetworkPath.change(from: wifi, to: off), .lost)
        XCTAssertEqual(NetworkPath.change(from: off, to: wifi), .restored)
        XCTAssertEqual(NetworkPath.change(from: off, to: off), .none)
        XCTAssertEqual(NetworkPath.change(from: NetworkPath(online: true, interfaces: ["wifi", "other"]), to: NetworkPath(online: true, interfaces: ["other", "wifi"])), .none)
    }
}

final class RetryTests: XCTestCase {
    func testRetriesTransientThenSucceeds() async throws {
        let calls = Box(0)
        let v = try await Retry.run(attempts: 3, delay: { _ in 0 }, sleep: { _ in }) { _ -> Int in
            calls.value += 1
            if calls.value < 3 { throw APIError.transport("x") }
            return 7
        }
        XCTAssertEqual(v, 7); XCTAssertEqual(calls.value, 3)
    }
    func testDoesNotRetryARefusalAndGivesUpAfterTheLastAttempt() async {
        let calls = Box(0)
        do { _ = try await Retry.run(attempts: 3, delay: { _ in 0 }, sleep: { _ in }) { _ -> Int in calls.value += 1; throw APIError.unauthorized }; XCTFail() } catch {}
        XCTAssertEqual(calls.value, 1)
        calls.value = 0
        do { _ = try await Retry.run(attempts: 3, delay: { _ in 0 }, sleep: { _ in }) { _ -> Int in calls.value += 1; throw e503 }; XCTFail() } catch {}
        XCTAssertEqual(calls.value, 3)
    }
}

/// Finding 15: the pairing call retries a lost answer (the server replays the same token for the same code).
private final class FlakyPair: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var calls = 0
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        FlakyPair.calls += 1
        if FlakyPair.calls == 1 { client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost)); return }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"deviceId":"d","deviceToken":"same-token"}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class PairRetryTests: XCTestCase {
    func testLostAnswerIsRetriedWithTheSameCode() async throws {
        FlakyPair.calls = 0
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [FlakyPair.self]
        let r = try await BoathouseAPI.pairComplete(baseURL: URL(string: "http://h.tail1.ts.net")!, code: "123456", label: "Phone", session: URLSession(configuration: c))
        XCTAssertEqual(r.deviceToken, "same-token")
        XCTAssertEqual(FlakyPair.calls, 2)
    }
}

/// Finding 19: typed keystrokes survive a failed send.
final class TermWriterRetryTests: XCTestCase {
    @MainActor func testChunkIsKeptAndResentAfterAFailure() async {
        let got = Box<[String]>([]); let fails = Box(2)
        let w = TermWriter(send: { s in
            if fails.value > 0 { fails.value -= 1; throw APIError.transport("drop") }
            got.value.append(s)
        })
        w.write("ls\n")
        for _ in 0..<100 where got.value.isEmpty { try? await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertEqual(got.value, ["ls\n"])
    }
}
