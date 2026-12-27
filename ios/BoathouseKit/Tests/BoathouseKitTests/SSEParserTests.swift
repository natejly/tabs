import XCTest
@testable import BoathouseKit

final class SSEParserTests: XCTestCase {
    // Port of 'SseParser: CRLF, comments, split chunks, multi-line data' in daemon/src/transport.test.ts.
    func testCRLFCommentsSplitChunksMultiLineData() {
        var p = SSEParser()
        XCTAssertEqual(p.feed(": hi\r\nevent: notify\r\nda"), [])
        XCTAssertEqual(p.feed("ta: {\"a\":\ndata: 1}\r\n\r\nevent: x\ndata: y\n\n"), [
            SSEEvent(event: "notify", data: "{\"a\":\n1}"),
            SSEEvent(event: "x", data: "y"),
        ])
    }

    func testCRLFSplitBetweenChunks() {
        var p = SSEParser()
        XCTAssertEqual(p.feed("event: a\r"), [])
        XCTAssertEqual(p.feed("\ndata: 1\r"), [])
        XCTAssertEqual(p.feed("\n\r"), [])
        XCTAssertEqual(p.feed("\n"), [SSEEvent(event: "a", data: "1")])
    }

    func testLoneCRTerminators() {
        var p = SSEParser()
        XCTAssertEqual(p.feed("data: x\r\r"), [])  // trailing CR could be half of CRLF
        XCTAssertEqual(p.feed("data: y\n\n").map(\.data), ["x", "y"])
    }

    func testDefaultEventNameAndIdAndNoSpace() {
        var p = SSEParser()
        let out = p.feed("id: 7\ndata:nospace\n\n")
        XCTAssertEqual(out, [SSEEvent(event: "message", data: "nospace", id: "7")])
        XCTAssertEqual(p.lastEventId, "7")
    }

    func testCommentsAndEmptyDataDispatchNothing() {
        var p = SSEParser()
        XCTAssertEqual(p.feed(": heartbeat\n\n"), [])
        XCTAssertEqual(p.feed("event: only-name\n\n"), [])
    }

    func testMultibyteSplitAcrossChunks() {
        var p = SSEParser()
        let bytes = Array("data: héllo\n\n".utf8)
        let cut = bytes.firstIndex(of: 0xC3)! + 1 // inside é
        XCTAssertEqual(p.feed(Data(bytes[..<cut])), [])
        XCTAssertEqual(p.feed(Data(bytes[cut...])), [SSEEvent(event: "message", data: "héllo")])
    }

    func testServerFrameShape() throws {
        var p = SSEParser()
        let e = p.feed("event: entry\ndata: {\"seq\":1,\"updatedSeq\":2,\"entryId\":\"e1\",\"agentId\":\"a\",\"body\":{\"kind\":\"notice\",\"text\":\"hi\"},\"createdAt\":5}\n\n")
        XCTAssertEqual(e.count, 1)
        let entry = try JSONDecoder().decode(Entry.self, from: Data(e[0].data.utf8))
        XCTAssertEqual(entry.body, .notice(NoticeBody(text: "hi")))
    }

    func testBackoffDoublesToFifteen() {
        XCTAssertEqual((0..<6).map { EventStream.backoff(attempt: $0) }, [1, 2, 4, 8, 15, 15])
    }

    func testOrderedTasksWaitForTheOneBefore() async {
        let q = OrderedTasks()
        var log: [Int] = []
        q.add {
            try? await Task.sleep(nanoseconds: 40_000_000)
            log.append(1)
        }
        q.add { log.append(2) }
        let done = expectation(description: "the queue is empty") // not a fixed wait: a busy machine is late
        q.add { done.fulfill() }
        await fulfillment(of: [done], timeout: 10)
        XCTAssertEqual(log, [1, 2])
    }
}
