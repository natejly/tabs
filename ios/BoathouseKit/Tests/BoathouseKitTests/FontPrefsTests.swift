import XCTest
@testable import BoathouseKit

final class FontPrefsTests: XCTestCase {
    func testDesigns() {
        XCTAssertEqual(FontPrefs.choice(nil), FontChoice(design: .standard, custom: nil))
        XCTAssertEqual(FontPrefs.choice("system"), FontChoice(design: .standard, custom: nil))
        XCTAssertEqual(FontPrefs.choice("rounded").design, .rounded)
        XCTAssertEqual(FontPrefs.choice("serif").design, .serif)
        XCTAssertEqual(FontPrefs.choice("mono").design, .monospaced)
        XCTAssertEqual(FontPrefs.choice("nope"), FontChoice(design: .standard, custom: nil))
    }

    func testCustomFamilies() {
        XCTAssertEqual(FontPrefs.choice("plex").custom, "IBM Plex Sans")
        XCTAssertEqual(FontPrefs.choice("quattro").custom, "iA Writer Quattro S")
        XCTAssertEqual(FontPrefs.choice("local:Helvetica Neue"), FontChoice(design: .standard, custom: "Helvetica Neue"))
    }

    func testTypeStepClamps() {
        XCTAssertEqual(FontPrefs.typeStep(nil), 0)
        XCTAssertEqual(FontPrefs.typeStep(-2), -2)
        XCTAssertEqual(FontPrefs.typeStep(1.6), 2)
        XCTAssertEqual(FontPrefs.typeStep(4), 3)
        XCTAssertEqual(FontPrefs.typeStep(-9), -3)
    }
}
