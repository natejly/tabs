import Foundation
import XCTest
@testable import BoathouseKit

private func tmpDir() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("bh-recon-\(UUID().uuidString)") }

private func userEntry(_ id: String, seq: Int = 1) -> Entry {
    Entry(seq: seq, entryId: id, agentId: "a", body: .userMessage(UserMessageBody(text: "hi", initiator: "user")))
}
private func replyEntry(_ id: String, seq: Int = 2) -> Entry {
    Entry(seq: seq, entryId: id, agentId: "a", body: .assistantText(AssistantTextBody(text: "hello")))
}

/// Succeeds, or throws `error`; an optional gate holds the request mid-flight.
private final class ReconcileSender: OutboxSender, @unchecked Sendable {
    var error: Error?
    var gate: Gate?
    func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef { AttachmentRef(id: "att-\(name)", name: name) }
    func send(_ request: SendPromptRequest) async throws {
        if let g = gate { await g.wait() }
        if let e = error { throw e }
    }
}

private final class Seen: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [OutboxSnapshot] = []
    func add(_ s: OutboxSnapshot) { lock.lock(); all.append(s); lock.unlock() }
    var snapshots: [OutboxSnapshot] { lock.lock(); defer { lock.unlock() }; return all }
}

final class OutboxReconcileTests: XCTestCase {
    func testLandedMatchesOnlyUserMessagesByEntryId() {
        let items = [OutboxItem(messageId: "m1", agentId: "a", text: "x", createdAt: 0), OutboxItem(messageId: "m2", agentId: "a", text: "y", createdAt: 0)]
        XCTAssertEqual(OutboxReconcile.landed(items, in: [userEntry("m2"), userEntry("zzz")]), ["m2"])
        XCTAssertEqual(OutboxReconcile.landed(items, in: [replyEntry("m1")]), [])
        XCTAssertEqual(OutboxReconcile.landed(items, in: [userEntry("other")]), [])
    }

    func testReconcileRemovesAndPersists() async {
        let dir = tmpDir()
        let ob = Outbox(directory: dir)
        await ob.add(agentId: "a", text: "hi", messageId: "m1")
        let first = await ob.reconcile(with: [userEntry("m1")])
        XCTAssertEqual(first, ["m1"])
        let second = await ob.reconcile(with: [userEntry("m1")])
        XCTAssertEqual(second, [])
        let left = await ob.items()
        XCTAssertEqual(left, [])
        let reopened = await Outbox(directory: dir).items()
        XCTAssertEqual(reopened, [])
    }

    func testEchoBeforeAck() async {
        let ob = Outbox(directory: tmpDir())
        let s = ReconcileSender(); let gate = Gate(); s.gate = gate
        await ob.add(agentId: "a", text: "hi", messageId: "m1")
        let t = Task { await ob.deliver(messageId: "m1", using: s) }
        await gate.waitUntilEntered()
        let removed = await ob.reconcile(with: [userEntry("m1")])
        XCTAssertEqual(removed, ["m1"])
        await gate.open()
        let d = await t.value
        XCTAssertEqual(d, .sent)
        let left = await ob.items()
        XCTAssertEqual(left, [])
    }

    func testReplyBeforeAckKeepsItemUntilUserEntryArrives() async {
        let ob = Outbox(directory: tmpDir())
        await ob.add(agentId: "a", text: "hi", messageId: "m1")
        let r1 = await ob.reconcile(with: [replyEntry("m1")])
        XCTAssertEqual(r1, [])
        let still = await ob.items()
        XCTAssertEqual(still.count, 1)
        let r2 = await ob.reconcile(with: [replyEntry("r1"), userEntry("m1")])
        XCTAssertEqual(r2, ["m1"])
        let left = await ob.items()
        XCTAssertEqual(left, [])
    }

    func testReconnectPageClearsAFailedSend() async {
        let ob = Outbox(directory: tmpDir())
        let s = ReconcileSender(); s.error = APIError.transport("x")
        await ob.add(agentId: "a", text: "hi", messageId: "m1")
        let d = await ob.deliver(messageId: "m1", using: s)
        XCTAssertEqual(d, .queued)
        let items = await ob.items()
        XCTAssertEqual(items.first?.failures, 1)
        let removed = await ob.reconcile(with: [userEntry("m1"), replyEntry("r1")])
        XCTAssertEqual(removed, ["m1"])
        let left = await ob.items()
        XCTAssertEqual(left, [])
    }

    func testRestoredFromDiskIsClearedByCachedEntries() async {
        let dir = tmpDir()
        let ob = Outbox(directory: dir)
        await ob.add(agentId: "a", text: "hi", messageId: "m1")
        let reborn = Outbox(directory: dir)
        let before = await reborn.items()
        XCTAssertEqual(before.count, 1)
        let removed = await reborn.reconcile(with: [userEntry("m1")])
        XCTAssertEqual(removed, ["m1"])
        let left = await reborn.items()
        XCTAssertEqual(left, [])
    }

    func testSendingFlagAndObserverVersions() async {
        let ob = Outbox(directory: tmpDir())
        let seen = Seen()
        await ob.observe { seen.add($0) }
        let s = ReconcileSender(); let gate = Gate(); s.gate = gate
        await ob.add(agentId: "a", text: "hi", messageId: "m1")
        let t = Task { await ob.deliver(messageId: "m1", using: s) }
        await gate.waitUntilEntered()
        let mid = await ob.snapshot()
        XCTAssertTrue(mid.sending.contains("m1"))
        await gate.open()
        let d = await t.value
        XCTAssertEqual(d, .sent)
        let after = await ob.snapshot()
        XCTAssertTrue(after.sending.isEmpty)
        let snaps = seen.snapshots
        XCTAssertGreaterThan(snaps.count, 1)
        for i in 1..<snaps.count { XCTAssertGreaterThan(snaps[i].version, snaps[i - 1].version) }
        XCTAssertEqual(snaps.last?.items, [])
    }

    func testBubbleState() {
        let fresh = OutboxItem(messageId: "m", agentId: "a", text: "x", createdAt: 0)
        XCTAssertEqual(OutboxReconcile.state(fresh, sending: true, canWrite: true), .sending)
        XCTAssertEqual(OutboxReconcile.state(fresh, sending: false, canWrite: true), .sending)
        var errored = fresh; errored.lastError = "nope"
        XCTAssertEqual(OutboxReconcile.state(errored, sending: true, canWrite: false), .failed("nope"))
        var flaky = fresh; flaky.attempts = 3; flaky.failures = Outbox.showFailedAfter
        XCTAssertEqual(OutboxReconcile.state(flaky, sending: false, canWrite: true), .failed(nil))
        XCTAssertEqual(OutboxReconcile.state(flaky, sending: true, canWrite: true), .sending)
        XCTAssertEqual(OutboxReconcile.state(fresh, sending: false, canWrite: false), .waiting("Waiting for connection"))
        var restored = fresh; restored.attempts = 1
        XCTAssertEqual(OutboxReconcile.state(restored, sending: false, canWrite: true), .waiting("Waiting to send"))
    }
}
