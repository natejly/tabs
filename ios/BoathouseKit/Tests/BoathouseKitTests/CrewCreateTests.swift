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

    func testMovingCrewChangesOnlyCrewOrder() {
        let layout = CrewLayout(order: ["bot", "crew-a", "crew-b"], pins: ["pin"], members: ["crew-a": ["a"]])
        let moved = layout.movingCrew(from: IndexSet(integer: 1), to: 0, crewIds: ["crew-a", "crew-b"])
        XCTAssertEqual(moved.order, ["bot", "crew-b", "crew-a"])
        XCTAssertEqual(moved.pins, layout.pins)
        XCTAssertEqual(moved.members, layout.members)
    }
}
