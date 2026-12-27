import XCTest
@testable import BoathouseKit

private func tmp() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("bh-test-\(UUID().uuidString)") }

final class CacheTests: XCTestCase {
    func testRoundTripAndTrimTo200Newest() {
        let c = Cache(directory: tmp())
        let es = (1...250).map { Entry(seq: $0, entryId: "e\($0)", agentId: "a", body: .notice(NoticeBody(text: "\($0)"))) }
        c.saveEntries(es.shuffled(), agentId: "a")
        let back = c.entries(agentId: "a")
        XCTAssertEqual(back.count, 200)
        XCTAssertEqual(back.first?.seq, 51)
        XCTAssertEqual(back.last?.seq, 250)
        XCTAssertEqual(c.entries(agentId: "other"), [])
    }
    func testAgentsAndHostileIdStaysInDirectory() {
        let dir = tmp()
        let c = Cache(directory: dir)
        c.saveEntries([Entry(seq: 1, entryId: "e", agentId: "../x", body: .notice(NoticeBody(text: "t")))], agentId: "../x")
        XCTAssertEqual(c.entries(agentId: "../x").count, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.deletingLastPathComponent().appendingPathComponent("x.json").path))
        c.saveAgents([try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"a","name":"A"}"#.utf8))])
        XCTAssertEqual(c.agents().first?.name, "A")
    }
}

private final class FakeSender: OutboxSender, @unchecked Sendable {
    var log: [String] = []
    var sent: [SendPromptRequest] = []
    var failSendWith: Error?
    func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef {
        log.append("upload:\(name)")
        return AttachmentRef(id: "att-\(name)", name: name)
    }
    func send(_ r: SendPromptRequest) async throws {
        if let e = failSendWith { throw e }
        log.append("send:\(r.text)"); sent.append(r)
    }
}

final class OutboxTests: XCTestCase {
    func testAnUploadCarriesTheNameTheOwnerPicked() {
        XCTAssertEqual(OutboxFile(name: "0-my_note.txt", mime: "text/plain", original: "my note.txt").shown, "my note.txt")
        XCTAssertEqual(OutboxFile(name: "12-3-report.pdf", mime: "application/pdf").shown, "3-report.pdf") // saved before `original`
    }

    func testReplayInOrderUploadsFirstAndQueues() async throws {
        let dir = tmp()
        let ob = Outbox(directory: dir)
        let file = dir.appendingPathComponent("doc.pdf"); try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data("pdf".utf8).write(to: file)
        await ob.add(agentId: "a", text: "one", messageId: "m1")
        await ob.add(agentId: "a", text: "two", files: [(name: "doc.pdf", mime: "application/pdf", url: file)], messageId: "m2")
        let s = FakeSender()
        let sent = await ob.replay(using: s)
        XCTAssertEqual(sent, ["m1", "m2"])
        XCTAssertEqual(s.log, ["send:one", "upload:doc.pdf", "send:two"])
        XCTAssertTrue(s.sent.allSatisfy { $0.queue == true })
        XCTAssertEqual(s.sent[1].attachments, ["att-doc.pdf"])
        XCTAssertEqual(s.sent.map(\.messageId), ["m1", "m2"])
        let left = await ob.items()
        XCTAssertEqual(left, [])
    }

    func testPersistsAcrossInstancesAndDelete() async {
        let dir = tmp()
        let a = Outbox(directory: dir)
        await a.add(agentId: "a", text: "x", messageId: "m1")
        await a.add(agentId: "a", text: "y", messageId: "m2")
        let b = Outbox(directory: dir)
        let ids = await b.items().map(\.messageId)
        XCTAssertEqual(ids, ["m1", "m2"])
        await b.remove(messageId: "m1")
        let rest = await Outbox(directory: dir).items().map(\.messageId)
        XCTAssertEqual(rest, ["m2"])
    }

    func testOfflineKeepsOrderAndDoubleReplayIsHarmless() async {
        let ob = Outbox(directory: tmp())
        await ob.add(agentId: "a", text: "x", messageId: "m1")
        await ob.add(agentId: "a", text: "y", messageId: "m2")
        let s = FakeSender()
        s.failSendWith = APIError.transport("offline")
        var sent = await ob.replay(using: s)
        XCTAssertEqual(sent, [])
        var n = await ob.items().count
        XCTAssertEqual(n, 2)
        s.failSendWith = nil
        sent = await ob.replay(using: s)
        XCTAssertEqual(sent, ["m1", "m2"])
        sent = await ob.replay(using: s) // nothing left; same ids would be idempotent server-side anyway
        XCTAssertEqual(sent, [])
        n = await ob.items().count
        XCTAssertEqual(n, 0)
    }

    func testRefusalIsRecordedAndDoesNotBlockTheRest() async {
        let ob = Outbox(directory: tmp())
        await ob.add(agentId: "a", text: "x", messageId: "m1")
        await ob.add(agentId: "a", text: "y", messageId: "m2")
        final class Picky: OutboxSender, @unchecked Sendable {
            func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef { AttachmentRef(id: "i", name: name) }
            func send(_ r: SendPromptRequest) async throws { if r.text == "x" { throw APIError.server(status: 409, message: "Boathouse is stopped.") } }
        }
        let sent = await ob.replay(using: Picky())
        XCTAssertEqual(sent, ["m2"])
        let items = await ob.items()
        XCTAssertEqual(items.map(\.messageId), ["m1"])
        XCTAssertEqual(items[0].lastError, "Boathouse is stopped.")
    }
}
