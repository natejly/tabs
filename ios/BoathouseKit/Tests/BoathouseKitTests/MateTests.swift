import XCTest
@testable import BoathouseKit

final class MateTests: XCTestCase {
    /// Expected values are the output of the real `mateFor` in packages/protocol/src/avatar.ts (run under node), so iOS and desktop draw the same character.
    func testMateForMatchesProtocol() {
        let expected: [(String, String, String)] = [
            ("a", "drop", "butter"), ("b", "flower", "sky"), ("kite", "hex", "coral"), ("Recruiting", "blob", "butter"),
            ("main-agent", "drop", "coral"), ("", "flower", "sky"), ("agent_123abc", "triangle", "pink"),
            ("café-bot", "squircle", "coral"), ("bot-日本", "squircle", "mint"), (String(repeating: "x", count: 40), "flower", "lavender"),
            ("7f3a9c2e-1b4d-4e8a-9c3f-2d6e8a1b5c7d", "triangle", "coral"),
        ]
        for (id, shape, color) in expected {
            XCTAssertEqual(Mate.for(id: id), MateSpec(shape: shape, color: color), id)
        }
    }

    func testStoredMainAndFallbacks() {
        var av = AvatarSpec(); av.mate = MateSpec(shape: "hex", color: "mint")
        XCTAssertEqual(Mate.for(id: "zzz", avatar: av), MateSpec(shape: "hex", color: "mint"))
        XCTAssertEqual(Mate.for(id: "q", isMain: true), MateSpec(shape: "squircle", color: "lavender"))
        let json = Data(#"{"mate":{"shape":"nope","color":"nope"},"colors":{"accent":"ink"}}"#.utf8)
        let decoded = try! JSONDecoder().decode(AvatarSpec.self, from: json)
        XCTAssertEqual(decoded.mate, MateSpec(shape: "squircle", color: "lavender"))
        XCTAssertNil(try! JSONDecoder().decode(AvatarSpec.self, from: Data("{}".utf8)).mate)
        XCTAssertEqual(try! JSONDecoder().decode(AvatarSpec.self, from: JSONEncoder().encode(av)).mate, av.mate)
    }

    func testEveryPresenceMoodMapsAndEveryMateBuilds() {
        for m in AvatarMood.allCases { _ = MateMood(m) }
        XCTAssertEqual(MateMood(.approval), .waiting)
        XCTAssertEqual(MateMood(.sleeping), .sleepy)
        for s in Mate.shapes { XCTAssertNotNil(MateShape(rawValue: s), s) }
        for mood in MateMood.allCases { for s in MateShape.allCases { _ = CrewGeo.eyes(shape: s, mood: mood, open: 1, size: 40) } }
    }
}
