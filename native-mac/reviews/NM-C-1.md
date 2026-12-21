# NM-C review 1 (PR #1777): NM-016, NM-018, NM-058

Verdict: changes (one blocking issue, rest minor).

Evidence base: the package has no window shots by design (NATIVE-MAC section 2 says the acceptance is the menu JSON). I read shots/NM-C/after/menu.json, nmc-spikes.json, before/menu.json and the PR diff. There are no PNGs, so glass/solid/light/dark variants do not apply to these rows. Both `_failed/console.log` files hold the same single 400 line, so it is not a regression.

## Acceptance
- NM-016: top level is Tabs, File, Edit, View, Go, Tab, History, Bookmarks, Window, Help. Labels read "Tabs" with no regex. No reload, forceReload or toggleDevTools role remains. Help has `role: help`. File has Close with CmdOrCtrl+W and Close Window on Shift+W. Edit has one Paste and Match Style, Find, Spelling, Substitutions, Speech, and Emoji & Symbols on ⌃⌘Space. View has ⌃⌘S sidebar, Layout checks and Enter Full Screen as a role. Window has Minimize, Zoom, Bring All to Front. All met on the template. Window/Help system items and the tabbing opt-out are device-untested, as the spec allows.
- NM-018: app text menu order, Title Case, Look Up, Services, Share, Substitutions, Speech, `frame` passed to popup. Met per the diff and tests. Translate and Search with Google are left out and the PR says why.
- NM-058: RESERVED_COCOA and RESERVED_SYSTEM, a test over APP, WEB and EXTRA chords with an allowlist, and `bindable()` rejects reserved chords. Met.

## Blocking
1. NM-016, shots/NM-C/after/menu.json, duplicate shortcut glyphs.
   - ⇧⌘B appears on View > Layout > Cycle Layouts, View > Always Show Bookmarks Bar and Bookmarks > Always Show Bookmarks Bar.
   - ⌥⌘C appears on View > Developer > Inspect Elements and Go > Coding > Copy PR Link.
   - The before dump had no duplicate accelerators.
   - A Mac user sees two commands showing one key, and only one of them fires.
   - Fix: give each chord one item. Keep the accelerator on the item the chord actually runs and drop it on the other (display only). Add an assertion to appMenu.test.ts that no accelerator repeats across visible items.

## Minor
- Bookmarks bar is both a View item and a Bookmarks item, and Downloads is in both History and Window. This matches Chrome, so keep it but drop the duplicate accelerators.
- Go > Coding is both an item (⇧⌘C) and a submenu with the same name. Rename the submenu to "Coding Tools".
- Menu order Go, Tab, History, Bookmarks departs from Chrome and Safari (History, Bookmarks, Tab, Window). Reorder if the spec allows it.
- The app menu still shows "Warn Before Quitting" (NM-D1 owns it). The Quit item has no role, so it relies on the hold-to-quit wrapper.
- "Full" layout shows ⌘O, which native users read as Open. The chord is existing, so this is not caused by this PR.
- Open File… lost its ⌘⌥O display and Close Tab lost ⌘W. Both are documented in the PR.
- The Developer submenu and Dev mode show in the dev-build dump. The `devOnly` id gating exists, but no packaged dump was taken to confirm the items disappear.

## Diff checks
- Edits outside NM-C's blocks: `bookmarksMenuLogic.ts` (one-line match on the View label), `BotEditor.tsx` (data-text-replace) and the protocol index are small and on-topic.
- Removed CSS selectors: none. No CSS touched.
- Tests: `menuTpl.test.ts` is removed along with `menuTpl.ts`, and `appMenu.test.ts` replaces it. The G-22 baseline went to empty because the guard now passes, so nothing was weakened.
- Hard-coded values: none that matter. All the work is in main-process menus.
