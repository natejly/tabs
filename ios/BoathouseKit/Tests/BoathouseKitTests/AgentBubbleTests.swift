import XCTest
@testable import BoathouseKit

final class AgentBubbleTests: XCTestCase {
    // Values computed by protocol bubbleTone (botid.ts): hex -> (light bg, dark bg); all fg are 0x14161a.
    static let ts: [(String, UInt32, UInt32)] = [
        ("#2BB3A3", 0x2bb3a3, 0x229a8c), ("#F07B6B", 0xf07b6b, 0xc96456), ("#9B8CF2", 0x9b8cf2, 0x8477d0), ("#7FB685", 0x7fb685, 0x649469),
        ("#5DA9E9", 0x5da9e9, 0x498cc4), ("#F2C14E", 0xe7b641, 0xa97f00), ("#E58FB5", 0xe58fb5, 0xb56b8c), ("#F39A4B", 0xf39a4b, 0xbd7129),
    ]
    func testBladeColorsReachAAAndMatchTS() {
        for (hex, l, d) in Self.ts {
            for (dark, want) in [(false, l), (true, d)] {
                let t = AgentBubble.tone(hex, dark: dark)!
                XCTAssertGreaterThanOrEqual(AgentBubble.contrast(t.fg, t.bg), 4.5, "\(hex) dark=\(dark)")
                XCTAssertEqual(t.bg, want, "\(hex) dark=\(dark) bg")
                XCTAssertEqual(t.fg, 0x14161a, "\(hex) dark=\(dark) fg")
            }
        }
    }
    func testInvalidIsNil() { XCTAssertNil(AgentBubble.tone(nil, dark: false)); XCTAssertNil(AgentBubble.tone("teal", dark: true)); XCTAssertNil(AgentBubble.tone("#12", dark: false)) }
}
