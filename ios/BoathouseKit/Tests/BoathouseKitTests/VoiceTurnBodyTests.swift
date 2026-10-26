import XCTest
@testable import BoathouseKit

final class VoiceTurnBodyTests: XCTestCase {
    private func json(_ barge: Bool) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: BoathouseAPI.voiceTurnBody(agentId: "a1", text: "hi", barge: barge)) as! [String: Any]
    }
    func testBargeOmittedWhenFalse() throws {
        let j = try json(false)
        XCTAssertNil(j["barge"])
        XCTAssertEqual(j["agentId"] as? String, "a1")
        XCTAssertEqual(j["text"] as? String, "hi")
    }
    func testBargeTrueSent() throws {
        XCTAssertEqual(try json(true)["barge"] as? Bool, true)
    }
}
