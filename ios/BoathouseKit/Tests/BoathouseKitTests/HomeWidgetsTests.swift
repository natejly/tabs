import XCTest
@testable import BoathouseKit

final class HomeWidgetsTests: XCTestCase {
    private let json = #"{"id":"w1","title":"T","updatedAt":1,"elements":[{"type":"list","toggleable":true,"items":[{"text":"milk"},{"text":"eggs","done":true}]},{"type":"counter","label":"cups","value":2,"step":2},{"type":"row","items":[{"type":"button","label":"Go","action":{"type":"url","url":"https://x.com"}}]},{"type":"mystery"}]}"#

    func testDecodeAndTaps() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let s = HomeWidgetStore(directory: dir)
        let w = try JSONDecoder().decode(HomeWidget.self, from: Data(json.utf8))
        XCTAssertEqual(w.elements[2].row?.first?.action?.url, "https://x.com")
        s.replace(with: [w])
        s.toggle(widget: "w1", element: 0, item: 0)
        s.bump(widget: "w1", element: 1, by: 1)
        XCTAssertEqual(s.widget("w1")?.elements[0].items?[0].done, true)
        XCTAssertEqual(s.widget("w1")?.elements[1].value, 4)
        let e = try XCTUnwrap(s.pendingEdits()["w1"])
        XCTAssertEqual(e.counters.first?.value, 4)
        // A server refresh keeps unsynced taps on screen, then clears once sent.
        s.replace(with: [w])
        XCTAssertEqual(s.widget("w1")?.elements[1].value, 4)
        s.clearEdits(["w1"]); XCTAssertTrue(s.pendingEdits().isEmpty)
    }
}
