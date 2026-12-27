import XCTest
@testable import BoathouseKit

final class ThemeSyncTests: XCTestCase {
    func testServerAndPhoneKeysMap() {
        XCTAssertEqual(ThemeSync.local(theme: "light"), "light")
        XCTAssertEqual(ThemeSync.local(theme: "dark"), "dark")
        XCTAssertEqual(ThemeSync.local(theme: "nord"), "nord") // the trimmed set is restored (P127)
        XCTAssertEqual(ThemeSync.local(theme: "neon"), "dark")
        XCTAssertEqual(ThemeSync.local(theme: "system"), "dark")
        XCTAssertEqual(ThemeSync.local(theme: nil), "dark")
        XCTAssertEqual(ThemeSync.server(theme: "light"), "light")
        XCTAssertEqual(ThemeSync.server(theme: "rose-pine"), "rose-pine")
        XCTAssertEqual(ThemeSync.local(accent: "pink"), "pink")
        XCTAssertEqual(ThemeSync.local(accent: "default"), "default")
        XCTAssertEqual(ThemeSync.local(accent: nil), "default")
    }
    func testCatalogMatchesDesktopThemes() {
        XCTAssertEqual(Array(ThemeCatalog.themes.map(\.id).prefix(3)), ["dark", "light", "midnight"])
        XCTAssertNotNil(ThemeCatalog.theme("orchid-dark"))
        XCTAssertEqual(ThemeSync.local(theme: "t3-chat-dark"), "orchid-dark") // saved before the rename
        XCTAssertEqual(ThemeCatalog.theme("midnight")?.dark, true)
        XCTAssertEqual(ThemeSync.local(theme: "midnight"), "midnight")
        XCTAssertEqual(ThemeCatalog.theme("dark")?.bg, 0x1e1e1e)
        XCTAssertEqual(ThemeCatalog.theme("light")?.bg, 0xffffff)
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
