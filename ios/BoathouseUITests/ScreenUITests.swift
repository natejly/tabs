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

    func testVoiceOverlay() {
        let app = XCUIApplication()
        app.launchArguments = ["-talk-preview"]
        app.launch()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        XCTAssertTrue(app.buttons["End call"].waitForExistence(timeout: 8))
        for _ in 0..<2 {
            let allow = springboard.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "OK"])).firstMatch
            if allow.waitForExistence(timeout: 2) { allow.tap() }
        }
        XCTAssertFalse(app.staticTexts["Always listening"].exists)
        for label in ["Show voice thread", "Voice settings", "Mute", "End call"] {
            let b = app.buttons[label]
            XCTAssertTrue(b.exists, label)
            XCTAssertGreaterThanOrEqual(b.frame.width, 44, label)
            XCTAssertGreaterThanOrEqual(b.frame.height, 44, label)
        }
        app.buttons["Show voice thread"].tap()
        XCTAssertTrue(app.buttons["Hide voice thread"].waitForExistence(timeout: 2))
        app.buttons["Voice settings"].tap()
        XCTAssertTrue(app.sliders["Voice speed"].waitForExistence(timeout: 2))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "voice-overlay"; shot.lifetime = .keepAlways
        add(shot)
        app.buttons["End call"].tap()
        XCTAssertFalse(app.buttons["End call"].waitForExistence(timeout: 2))
    }

    func testCrewHeader() {
        let app = XCUIApplication()
        app.launchArguments = ["-uiPreviewFixtures", "-uiPreviewCrew"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["crewMemberStack"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'Crew ·'")).firstMatch.exists)
        let more = app.buttons["More"]
        XCTAssertTrue(more.exists)
        XCTAssertGreaterThan(more.frame.midX, app.frame.width * 0.75)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "crew-header"; shot.lifetime = .keepAlways; add(shot)
    }

    func testChatOpensAtBottom() {
        for args in [["-uiPreviewFixtures", "-uiPreviewChatReady"], ["-uiPreviewFixtures", "-uiPreviewCrew"]] {
            let app = XCUIApplication()
            app.launchArguments = args
            app.launch()
            XCTAssertTrue(app.buttons["Back"].waitForExistence(timeout: 8), "\(args)"); XCTAssertFalse(app.buttons["Scan the QR code"].exists, "pairing sheet covers the chat")
            // Late transcript loads and images must not leave us above the newest message.
            sleep(3)
            XCTAssertFalse(app.buttons["Scroll to latest"].exists, "not at bottom: \(args)")
            let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "chat-bottom-\(args.last!)"; shot.lifetime = .keepAlways; add(shot)
            app.terminate()
        }
    }
}

final class TerminalUITests: XCTestCase {
    func testTerminalPanel() {
        let app = XCUIApplication()
        app.launchArguments = ["-terminal-preview"]
        app.launch()
        let row = app.descendants(matching: .any)["terminalRow-preview-claude"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 8))
        XCTAssertTrue(app.descendants(matching: .any)["terminalRow-preview-cursor"].exists)
        row.tap()
        XCTAssertTrue(app.descendants(matching: .any)["terminalWeb"].firstMatch.waitForExistence(timeout: 5))
        sleep(3)
        let open = XCTAttachment(screenshot: app.screenshot()); open.name = "terminal-open"; open.lifetime = .keepAlways; add(open)
        for label in ["Keyboard", "Escape", "Tab", "Shift Tab", "Control C", "Up arrow", "Down arrow", "Left arrow", "Right arrow"] {
            let b = app.buttons[label]
            XCTAssertTrue(b.exists, label)
            XCTAssertGreaterThanOrEqual(b.frame.height, 36, label)
        }
        app.buttons["Shift Tab"].tap()
        app.buttons["Keyboard"].tap()
        let kb = app.keyboards.firstMatch
        XCTAssertTrue(kb.waitForExistence(timeout: 5), "keyboard")
        for k in ["h", "i"] where kb.keys[k].exists { kb.keys[k].tap() }
        sleep(2)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "terminal-panel"; shot.lifetime = .keepAlways; add(shot)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(row.waitForExistence(timeout: 3))
        row.tap()
        XCTAssertTrue(app.descendants(matching: .any)["terminalWeb"].firstMatch.waitForExistence(timeout: 5))
    }
}
