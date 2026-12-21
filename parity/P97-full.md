# P97 Context-sensitive Chrome chords (full pass)

Built (all 5 rows): chrome-behavior-002, -004, -005, -007, -011.
- 002: from a web tab, Cmd+W closes the tab and the last tab closes the window (main hides to tray); Cmd+Shift+W stays Close Window; elsewhere Cmd+W unchanged.
- 004: Ctrl+PageUp/PageDown step tabs everywhere; Cmd+Opt+Left/Right step tabs in a web tab only.
- 005: Cmd+1-8 jump to tab N, Cmd+9 to the last tab, in a web tab only (Bots elsewhere).
- 007: Cmd+Shift+A opens tab search (new TabSearch dialog) in a web tab; chevron button in the strip; approval jump elsewhere.
- 011: Cmd+Left/Right are Back/Forward in a web tab (not while a field has focus; mirrored in RTL); tab switch elsewhere.
One source: shared/appChords.ts WEB_CHORDS + webMeaning(); cheat sheet gets an "In a web tab" group.

Left out: none.
Settings added: none.
QA later: real webview focus (Cmd+W last tab hides window, Cmd+1-9, Cmd+Shift+A, Cmd+arrows in a text field vs page), Ctrl+PageUp/Down in chat, RTL.
Checks: protocol typecheck clean; desktop typecheck only the baseline ModelSelect.tsx(45) error; webChords.test.ts 4/4.
