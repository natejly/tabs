import XCTest
@testable import BoathouseKit

final class CrewCreateTests: XCTestCase {
    private func json(_ c: CrewCreate) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(c)) as! [String: Any]
    }
    func testInstructionsEncodedWhenSet() throws {
        XCTAssertEqual(try json(CrewCreate(name: "x", memberIds: ["a"], instructions: "why"))["instructions"] as? String, "why")
    }
    func testInstructionsOmittedWhenNil() throws {
        XCTAssertNil(try json(CrewCreate(name: "x", memberIds: ["a"]))["instructions"])
    }
}
