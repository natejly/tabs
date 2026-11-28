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
