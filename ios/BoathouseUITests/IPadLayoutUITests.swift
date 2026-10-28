import XCTest

final class IPadLayoutUITests: XCTestCase {
    func testSplitViewShowsSidebarAndDetail() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "iPad only")
        let app = XCUIApplication()
        app.launchArguments = ["-uiPreviewFixtures", "-uiPreviewHome"]
        app.launch()
        let empty = app.staticTexts["Pick a Bot"]
        // Row buttons carry name + time + preview as one label.
        func bot(_ n: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label CONTAINS %@", n)).firstMatch }
        let row = bot("Recruiting")
        XCTAssertTrue(empty.waitForExistence(timeout: 8))
        XCTAssertTrue(row.waitForExistence(timeout: 3))
        row.tap()
        XCTAssertTrue(app.textFields["Ask Recruiting"].waitForExistence(timeout: 5))
        XCTAssertTrue(bot("Boathouse").exists, "sidebar stays visible next to the chat")
        XCTAssertFalse(empty.exists)
    }
}
