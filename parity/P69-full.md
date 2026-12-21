# P69 Browser toolbar and omnibox polish (full pass, feat/parity-p69-rest)

Rows built in this pass (first pass #1582 did 059, 061, 063, 067 swap, 071 glyph, 072 arrows, 074, 086, 087 bar, 089, 116, 073, 078 height):
- chrome-visual-068: "Show home button" (default off) and "Home page" settings; Home between Reload and the bar, opens the home page in the same tab or a new tab.
- chrome-visual-062: 9 px each side of the address bar (2 px gap + 7 px margin).
- chrome-visual-063/116: hover 6% light / 10% dark and press 8% / 16%, 300 ms colour ease.
- chrome-visual-067: Stop stays up to 1350 ms after a load ends under the pointer; the click does nothing during the hold.
- chrome-visual-071: the more button becomes a tinted "Update" pill (250 ms) while an update is available, downloading or ready; the menu gains the update action.
- chrome-visual-072: site-info glyph is the two-slider tune icon.
- chrome-visual-080: icon and text shift 7 / 6 px while editing.
- chrome-visual-082/083: zoom and popup-blocked chips sit inside the bar, radius 12, 16 px icon, 600 ms slide-in.
- chrome-visual-084: 1 px border when typed text differs from the page address after blur.
- chrome-visual-085: the suggestion popup is one radius-16 frame wrapping the bar (6 px sideways, 5 px above).
- chrome-visual-086/087: row metrics, right-capped hover fill 16 px short of the edge, 4 px accent bar.
- chrome-visual-088: typed match in bold, addresses in the info colour, hover/selected X removes a history row.
- chrome-visual-090: "Switch to this tab" chip under a history/bookmark row whose page is open (Tab then Enter from the keyboard).
- chrome-behavior-073: 12 px trailing edge padding, chip radius 12.
- chrome-behavior-078: Home optional (setting), 34 px buttons.

Already done, checked in code: 059, 060 (order; extensions 069 and profile 070 belong to other rows), 061, 074, 086 base, 089.
Left out: none from P69.

Settings added: showHomeButton (false), homepage ('' = New tab page; http or https only). Both on the Browser settings page.
Tests: matchSplit unit test; registry counts updated on purpose (329 / 261).
QA later: frame look in light/dark/glass, Tab to the chip, X on a history row, reload hold, update pill, chips animation, Home button.
