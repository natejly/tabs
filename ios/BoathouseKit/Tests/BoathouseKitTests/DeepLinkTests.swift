import XCTest
@testable import BoathouseKit

final class DeepLinkTests: XCTestCase {
    func testChat() {
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://chat/agent1?entry=e9")!), .chat(agentId: "agent1", entryId: "e9"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://chat/agent1")!), .chat(agentId: "agent1", entryId: nil))
        XCTAssertNil(DeepLink.parse(URL(string: "boathouse://chat")!))
    }
    func testScreen() {
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://screen/agent1")!), .screen(agentId: "agent1"))
        XCTAssertNil(DeepLink.parse(URL(string: "boathouse://screen")!))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://talk/agent1")!), .talk(agentId: "agent1"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://talk")!), .talk(agentId: nil))
    }
    func testFramesAndTaps() {
        let jpeg = Data([0xff, 0xd8, 0xff, 0xd9])
        var raw = Data("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: \(jpeg.count)\r\n\r\n".utf8)
        raw.append(jpeg)
        raw.append(Data("\r\n".utf8))
        XCTAssertEqual(JpegFrames.split(raw), [jpeg])
        XCTAssertEqual(JpegFrames.split(Data("nope".utf8)), [])
        XCTAssertEqual(ScreenPace.pace(foreground: true, cellular: false), "full")
        XCTAssertEqual(ScreenPace.pace(foreground: true, cellular: true), "slow")
        XCTAssertNil(ScreenPace.pace(foreground: false, cellular: false))
        XCTAssertEqual(ScreenPace.intervalNs(cellular: false), 200_000_000)
        XCTAssertEqual(ScreenScroll.direction(dx: 0, dy: -40), "down")
        XCTAssertEqual(ScreenScroll.direction(dx: 4, dy: 3), nil)
        XCTAssertEqual(ScreenScroll.amount(dx: 0, dy: 96), 2)
        XCTAssertTrue(PasswordType.blocked(PasswordType.refusal))
        XCTAssertFalse(PasswordType.blocked("Take control before typing"))
        XCTAssertEqual(TapPoint.map(viewX: 80, viewY: 40, viewW: 160, viewH: 100, screenW: 1280, screenH: 800), TapPoint(x: 640, y: 320))
        XCTAssertNil(TapPoint.map(viewX: 200, viewY: 10, viewW: 160, viewH: 100, screenW: 1280, screenH: 800))
        XCTAssertEqual(TapPoint.map(viewX: 100, viewY: 40, viewW: 200, viewH: 100, screenW: 1280, screenH: 800), TapPoint(x: 640, y: 320))
        XCTAssertNil(TapPoint.map(viewX: 10, viewY: 40, viewW: 200, viewH: 100, screenW: 1280, screenH: 800))
        XCTAssertEqual(HandoffCopy.title("2fa"), "Verification code")
    }
    func testPair() {
        let u = URL(string: "boathouse://pair?url=https%3A%2F%2Fmac.tail1234.ts.net&code=ABC123")!
        XCTAssertEqual(DeepLink.parse(u), .pair(url: URL(string: "https://mac.tail1234.ts.net")!, code: "ABC123"))
        XCTAssertNil(DeepLink.parse(URL(string: "boathouse://pair?url=https://x.y")!))
        XCTAssertNil(DeepLink.parse(URL(string: "boathouse://pair?url=file:///etc&code=1")!))
    }
    func testOpenFallbackAndJunk() {
        XCTAssertEqual(DeepLink.parse(URL(string: "https://mac.ts.net/open?agent=a&entry=e")!), .chat(agentId: "a", entryId: "e"))
        XCTAssertNil(DeepLink.parse(URL(string: "https://mac.ts.net/other?agent=a")!))
        XCTAssertNil(DeepLink.parse(URL(string: "other://chat/a")!))
        XCTAssertEqual(DeepLink.parse(href: "chat/a?entry=e"), .chat(agentId: "a", entryId: "e"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://inbox/result:e1")!), .mainChat) // the Inbox is gone: old push links open the main chat
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://inbox")!), .mainChat)
    }
    func testBannerStateMachine() {
        XCTAssertEqual(Connection.banner(pathOK: false, hostReachable: nil, healthOK: nil, unauthorized: false), .offline)
        XCTAssertEqual(Connection.banner(pathOK: true, hostReachable: false, healthOK: false, unauthorized: false), .hostUnreachable)
        XCTAssertEqual(Connection.banner(pathOK: true, hostReachable: true, healthOK: false, unauthorized: false), .serverDown)
        XCTAssertEqual(Connection.banner(pathOK: true, hostReachable: true, healthOK: true, unauthorized: true), .unpaired)
        XCTAssertEqual(Connection.banner(pathOK: true, hostReachable: nil, healthOK: nil, unauthorized: false), .none)
        XCTAssertTrue(ConnectionBanner.none.canWrite)
        XCTAssertFalse(ConnectionBanner.serverDown.canWrite)
        XCTAssertTrue(Connection.hostReachable(afterHealthFailure: APIError.server(status: 502, message: "")))
        XCTAssertFalse(Connection.hostReachable(afterHealthFailure: APIError.transport("timed out")))
    }
}
