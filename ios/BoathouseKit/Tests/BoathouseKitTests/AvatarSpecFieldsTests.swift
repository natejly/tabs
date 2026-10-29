import XCTest
@testable import BoathouseKit

final class AvatarSpecFieldsTests: XCTestCase {
    private func decode(_ json: String) throws -> AvatarSpec { try JSONDecoder().decode(AvatarSpec.self, from: Data(json.utf8)) }

    func testOldJSONGetsDefaults() throws {
        let s = try decode(#"{"glyph":"code","hat":"cap","eyewear":"none","accessory":"tie","colors":{"accent":"blue"}}"#)
        XCTAssertEqual(s.glyph, "code"); XCTAssertEqual(s.accent, "blue")
        XCTAssertEqual(s.shape, "pebble"); XCTAssertEqual(s.expression, "auto"); XCTAssertTrue(s.blush)
        XCTAssertEqual([s.outfit, s.prop, s.badge, s.background], ["none", "none", "none", "none"])
        XCTAssertNil(s.archetype); XCTAssertNil(s.photo)
    }

    func testFullJSONRoundTrips() throws {
        let json = #"{"glyph":"chart","hat":"hood","eyewear":"round","accessory":"scarf","colors":{"accent":"gold"},"shape":"bean","expression":"starry","blush":false,"outfit":"labcoat","prop":"laptop","badge":"bolt","background":"halo","archetype":"coder","photo":"data:image/jpeg;base64,AAAA"}"#
        let s = try decode(json)
        XCTAssertEqual(s.shape, "bean"); XCTAssertFalse(s.blush); XCTAssertEqual(s.archetype, "coder"); XCTAssertEqual(s.photo, "data:image/jpeg;base64,AAAA")
        let back = try decode(String(decoding: try JSONEncoder().encode(s), as: UTF8.self))
        XCTAssertEqual(back, s)
    }

    func testUnknownAndWrongTypesAreLenient() throws {
        let s = try decode(#"{"glyph":"nope","shape":"cube","blush":"yes","prop":7,"colors":{}}"#)
        XCTAssertEqual(s.glyph, "nope") // unknown ids are kept (they draw nothing) so a round-trip never drops them
        XCTAssertEqual(s.shape, "cube"); XCTAssertTrue(s.blush); XCTAssertEqual(s.prop, "none"); XCTAssertEqual(s.accent, "ink")
    }
}
