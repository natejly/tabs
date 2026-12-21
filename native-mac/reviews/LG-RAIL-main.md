# LG-RAIL review main (main session, feat/lg-rail, a6fb9a5c5)
Verdict: changes.

Review 2 passed this head, but the main session looked at the round 2 screenshots before showing them to the owner and found layout bugs the review missed. This file replaces review 2's verdict. Fix round 3 closes every blocking item below; review 3 checks them.

## Evidence (look at these yourself first)
All under P/audit-1219/native-mac/shots/LG-RAIL/:
- after-r2/chat-main__glass-dark.png, after-r2/chat-main__glass-light.png, after-r2/chat-main__solid-dark.png
- after-r2/chat-main-narrow__glass-light.png
- after-r2-increase-contrast/chat-main-narrow__glass-dark.png
- before/chat-main__solid-dark.png (build's classic rail, captured when the machine was not overloaded, so no banner shows there)

## Blocking
1. **The "Machine overloaded" banner breaks out of the rail, in every mode.**
   - In each after-r2 shot above, the banner's pill starts left of the window edge, so its text is clipped to "ine overloaded". It runs past the rail's right edge into the chat column: about 200 px wide at 2x, on a rail about 115 px wide.
   - It covers chat content (the "× Failed" line in the narrow light shot, the start of the "Mock reply" line in the narrow increase-contrast shot). It also covers a Bot tile.
   - It happens in glass and in solid mode, wide and narrow.
   - **Required:**
     - In the icon rail, every banner or notice the old wide sidebar could show (this load banner, and any other the sidebar renders) fits inside the rail width. Use a rail-sized status tile: a glyph, with the severity colour from the design tokens (never opacity).
     - The full text and its ··· actions open in the app's existing tooltip or popover component.
     - The tile has an accessible name with the full text, and can be reached and opened by keyboard.
     - Find the component that renders the banner. Check whether build's classic rail has the same bug (it likely does); fix both modes either way.
   - **Test:** force the banner on, with a fake load reading or an existing test hook and no real machine load. Assert that its box lies inside the rail's box and overlaps no Bot tile and no footer control, in glass and in solid mode.
2. **Short windows: the footer pushes controls out and hides the active Bot.**
   - In the narrow shots (window about 900 by 600 pt), the footer stack (seven buttons plus the bell) takes most of the rail height. The Bot list shows about one and a half tiles, and the active Bot (Atlas, with the "1" badge) is cut off. In after-r2/chat-main-narrow__glass-light.png the bell is not visible at all.
   - **Required:**
     - At every window size down to the app's minimum window size (find it in the main-process window code), every rail control stays reachable and nothing overlaps.
     - The Bot list is the only part that scrolls. It keeps the active Bot scrolled into view on load and when the selection changes.
     - The footer never pushes the bell or another control out of the window. If the footer does not fit, the lowest-priority foot items move into one "More" tile that opens the app's existing menu component. Plugin-contributed foot items go into it first; the bell, Settings and Search stay out.
     - Follow docs/ui/REFERENCE.md for the tile, the menu and any scroll fade.
   - **Test:** a test at the minimum window size that asserts every footer control is inside the window, no two rail elements overlap, and the active Bot tile is in view.
3. **Tiles are inconsistent.**
   - The crew tile has a visible, truncated label ("Launch c..."), while single Bot tiles have none.
   - **Required:** no visible text under any tile. The full name goes in the app's tooltip and in the accessible name, for every tile.
4. **The before and after shots are not comparable.**
   - The r2 before and after captures use different seeded avatars and different foot plugins (the before footer has Library, Search, Settings and the bell; the after footer has three more).
   - **Required:**
     - Recapture before (build) and after (this branch) from the same seeded data and the same plugin set.
     - Capture wide and narrow; glass light, glass dark and solid dark; Increase Contrast; Reduce Transparency; the app's minimum window size.
     - Capture at least glass-dark wide and narrow with the banner forced on.
     - Add rail crops for each. Look at every shot yourself, and say in the PR body what each shows.
   - Use only the test window of a throwaway run (its own PORT, BOATHOUSE_DATA_ROOT and --user-data-dir, BOATHOUSE_NO_FOCUS=1), never a full-screen capture.

## Also in this round
- Merge origin/build into the branch first (review 2 checked against a stale local ref while the network was down), and push.
- Keep every round 1 and round 2 test green, including the classic-parity tests. Update the parity fixture only for the intended changes above, and say so.

## Minor (not blocking)
- The footer tiles carry a bordered glass background, while Bot tiles are bare at rest. That is fine as specified; keep it consistent across modes.
