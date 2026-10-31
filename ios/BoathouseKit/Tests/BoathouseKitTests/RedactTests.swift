import XCTest
@testable import BoathouseKit

final class RedactTests: XCTestCase {
    func testSharedFixtures() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../../clients/browser-extension/redact.fixtures.json").standardized
        guard let data = try? Data(contentsOf: url) else { throw XCTSkip("fixture not reachable: \(url.path)") }
        let pairs = try JSONDecoder().decode([[String]].self, from: data)
        XCTAssertGreaterThan(pairs.count, 20)
        for p in pairs { XCTAssertEqual(Redact.redact(p[0]), p[1], "input: \(p[0])") }
    }

    func testErrorTextHidesKey() {
        let key = "sk-ant-api03-abcdefghijklmnopqrstuvwx"
        XCTAssertFalse(Visibility.errorText("Bad key \(key) for /Users/alice/x").contains(key))
        XCTAssertFalse(Visibility.errorText("Bad key \(key)").contains("abcdefghij"))
        XCTAssertEqual(Visibility.errorText("Bad key \(key) for /Users/alice/x"), "Bad key [secret hidden] for ~/x")
    }
}
