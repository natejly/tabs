## P33 Find bar (rest)

Check of origin/build: #1575 already built chrome-visual-096/097/098/099 (animation), chrome-behavior-018/084/085/028. The only missing piece was the dodge half of chrome-visual-099.

**Rows built in this pass**
- chrome-visual-099 (dodge): Electron's `found-in-page` selectionArea is compared with the bar's rect (`coversMatch`, 5 px gap as in Chrome's kMinFindWndDistanceFromSelection). If the bar would cover the current match it hops to the left edge (`.web-find.left`); it hops back when it covers again. Reset on close.

**Left out**: none.

**Settings added**: none.

**Tests**: `src/test/findDodge.test.ts` (overlap and 5 px gap). Desktop typecheck shows only the baseline ModelSelect.tsx error.

**QA later**: search for a word that sits at the top-right of a page; the bar should hop left and back; Esc resets it.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
