import XCTest
@testable import BoathouseKit

final class ThemeSyncTests: XCTestCase {
    func testServerAndPhoneKeysMap() {
        XCTAssertEqual(ThemeSync.local(theme: "system"), "auto")
        XCTAssertEqual(ThemeSync.local(theme: "nord"), "nord")
        XCTAssertEqual(ThemeSync.local(theme: "bogus"), "auto")
        XCTAssertEqual(ThemeSync.local(theme: nil), "auto")
        XCTAssertEqual(ThemeSync.server(theme: "auto"), "system")
        XCTAssertEqual(ThemeSync.server(theme: "rose-pine"), "rose-pine")
        XCTAssertEqual(ThemeSync.local(accent: "pink"), "pink")
        XCTAssertEqual(ThemeSync.local(accent: "default"), "default")
        XCTAssertEqual(ThemeSync.local(accent: nil), "default")
    }
    func testCatalogMatchesDesktopThemes() {
        XCTAssertEqual(ThemeCatalog.themes.count, 11)
        XCTAssertEqual(ThemeCatalog.theme("cream")?.bg, 0xfaf6ee)
        XCTAssertEqual(ThemeCatalog.theme("midnight")?.bg, 0x000000)
        XCTAssertEqual(ThemeCatalog.accent("pink")?.dark, 0xffaad1)
    }
    func testEverySwatchHasReadableFgOnItsBase() {
        for t in ThemeCatalog.themes {
            for a in ThemeCatalog.accents {
                let c = t.dark ? a.dark : a.light
                XCTAssertGreaterThanOrEqual(AgentBubble.contrast(ThemeSync.accentFg(on: c, preferDark: t.dark), c), 4.5, "\(t.id) \(a.id)")
                XCTAssertGreaterThanOrEqual(AgentBubble.contrast(c, t.bg), 3, "\(t.id) \(a.id)")
            }
        }
    }
}
