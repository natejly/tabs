import XCTest
@testable import BoathouseKit

final class AgentInkTests: XCTestCase {
    func testBladeColorsReachAA() {
        for h in [0x2BB3A3, 0xF07B6B, 0x9B8CF2, 0x7FB685, 0x5DA9E9, 0xF2C14E, 0xE58FB5, 0xF39A4B] as [UInt32] {
            let p = AgentInk.pair(String(format: "#%06X", h))!
            for bg in AgentInk.light { XCTAssertGreaterThanOrEqual(AgentInk.contrast(p.light, bg), 4.5, "\(h) light") }
            for bg in AgentInk.dark { XCTAssertGreaterThanOrEqual(AgentInk.contrast(p.dark, bg), 4.5, "\(h) dark") }
        }
    }
    func testInvalidIsNil() { XCTAssertNil(AgentInk.pair(nil)); XCTAssertNil(AgentInk.pair("teal")); XCTAssertNil(AgentInk.pair("#12")) }
}
