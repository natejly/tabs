import XCTest
@testable import BoathouseKit

final class ChromeLoginsTests: XCTestCase {
    let now = 1_800_000_000_000.0
    func login(_ site: String = "github.com", bot: String = "a", name: String = "Ada", source: String = "chrome", status: String = "active", expires: Double? = 1_800_000_000_000 + 6.5 * 86_400_000) -> ChromeLogin {
        ChromeLogin(id: "\(bot)-\(site)", agentId: bot, agentName: name, site: site, source: source, status: status, importedAt: now, expiresAt: expires, cookieCount: 3)
    }

    func testDecodesServerRowWithoutAnyValueField() throws {
        let json = #"[{"id":"g","agentId":"a","agentName":"Ada","site":"github.com","source":"box-signin","status":"expired","importedAt":1,"cookieCount":3}]"#
        let rows = try JSONDecoder().decode([ChromeLogin].self, from: Data(json.utf8))
        XCTAssertEqual(rows.first?.source, "box-signin")
        XCTAssertNil(rows.first?.expiresAt)
    }
    func testStatusAndSourceText() {
        XCTAssertEqual(LoginsModel.line(login(), now: now), "From your Mac · Expires in 6 days")
        XCTAssertEqual(LoginsModel.line(login(source: "box-signin"), now: now), "Signed in on the Bot's computer · Expires in 6 days")
        XCTAssertEqual(LoginsModel.status(login(status: "expired"), now: now), "Expired")
        XCTAssertEqual(LoginsModel.status(login(status: "missing"), now: now), "Signed out")
        XCTAssertEqual(LoginsModel.status(login(expires: now + 3 * 3_600_000), now: now), "Expires in 3 hours")
        XCTAssertEqual(LoginsModel.status(login(expires: now - 1), now: now), "Expired")
    }
    func testGroupsByBotThenSite() {
        let g = LoginsModel.groups([login("z.com", bot: "b", name: "Bo"), login(), login("a.com"), login("m.com", bot: "b", name: "Bo")])
        XCTAssertEqual(g.map(\.agentName), ["Ada", "Bo"])
        XCTAssertEqual(g.map { $0.rows.map(\.site) }, [["a.com", "github.com"], ["m.com", "z.com"]])
    }
}
