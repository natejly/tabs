import XCTest

final class ScreenUITests: XCTestCase {
    func testScreenControls() {
        let app = XCUIApplication()
        app.launchArguments = ["-screen-preview"]
        app.launch()
        let take = app.buttons["Take control"]
        XCTAssertTrue(take.waitForExistence(timeout: 8))
        take.tap()
        XCTAssertTrue(app.buttons["Hand back"].waitForExistence(timeout: 3))
        let field = app.textFields["Type"]
        XCTAssertTrue(field.waitForExistence(timeout: 3))
        field.tap()
        field.typeText("hi")
        app.buttons["Hand back"].tap()
        XCTAssertTrue(app.buttons["Take control"].waitForExistence(timeout: 3))
    }

    func testTalkSheet() {
        let app = XCUIApplication()
        app.launchArguments = ["-talk-preview"]
        app.launch()
        XCTAssertTrue(app.buttons["End"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Talking"].exists || app.navigationBars["Talking"].exists)
        app.buttons["End"].tap()
    }
}
