import XCTest
@testable import BoathouseKit

final class TaskRetryTests: XCTestCase {
    private func task(_ json: String) throws -> TaskItem {
        try JSONDecoder().decode(TaskItem.self, from: Data(#"{"id":"t","agentId":"a","title":"x","#.utf8 + Data(json.utf8)))
    }
    func testCanRetryOnlyWhenFailedRetryableAndNotRetried() throws {
        XCTAssertTrue(try task(#""status":"failed","retryable":true}"#).canRetry)
        XCTAssertFalse(try task(#""status":"failed","retryable":true,"retriedAt":5}"#).canRetry)
        XCTAssertFalse(try task(#""status":"failed"}"#).canRetry)
        XCTAssertFalse(try task(#""status":"running","retryable":true}"#).canRetry)
    }
}

final class InboxActionRouteTests: XCTestCase {
    private func route(_ extra: String) throws -> InboxModel.ActionRoute {
        InboxModel.route(try JSONDecoder().decode(InboxAction.self, from: Data(#"{"id":"reconnect","label":"Reconnect"\#(extra)}"#.utf8)))
    }
    func testRouting() throws {
        XCTAssertEqual(try route(""), .call)
        XCTAssertEqual(try route(#","navigate":"connect:google:a1""#), .hidden)
        XCTAssertEqual(try route(#","url":"https://example.com/x""#), .open(URL(string: "https://example.com/x")!))
    }
    func testNonHttpsNeverOpened() throws {
        for u in ["http://example.com", "javascript:alert(1)", "file:///etc/passwd", "boathouse://x", "not a url"] { XCTAssertEqual(try route(#","url":"\#(u)""#), .hidden, u) }
    }
}
