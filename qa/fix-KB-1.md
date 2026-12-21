# KB-1: ⌘B shown again for the sidebar

Worktree P/wt.noindex/kb-1, branch fix/kb-1-cmd-b-menu (cut from origin/build 2548415c6). Source: owner, 2026-12-20, "did you make the change that we should keep the old command b tab?"

## Scope
View > Hide/Show Sidebar shows ⌘B (Ctrl+B off the Mac) as its key again. ⌃⌘S and ⌘\ keep working as second keys the menu does not show. Settings > Shortcuts, the shortcuts sheet and BOATHOUSE.md say the same thing in the same words. Chords stay in appChords.ts. No behaviour change in the renderer: keynav.ts already maps ⌘B, ⌘\ and ⌃⌘S (Mac) to `hide-rail`.

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| KB-1.a menu shows ⌃⌘S, not ⌘B | confirmed | main/appMenu.ts:145 `cmd('sidebar2', 'Hide Sidebar', { id: ID.sidebar })`; MENU_EXEMPT line 67 says "alias of sidebar2 (⌘B stays; the item shows ⌃⌘S)" (since NM-C f00b4aad5) | item becomes `cmd('sidebar', ...)` so it shows Mod+B and replays chord `sidebar` (chordToKey gives ⌘B, keynav runs `hide-rail`). Exempt list: drop `sidebar`, add `sidebar2: 'second key of the sidebar toggle (⌃⌘S, Mac only)'`; `hidesidebar` stays exempt. |
| KB-1.b ⌃⌘S is a duplicate of the item | confirmed (consequence of .a) | appChords.ts:8 `sidebar2: 'Ctrl+Mod+S'` | stays in appChords.ts as the second key; exempt from the menu so no duplicate accelerator (the NM-C review rule). |
| KB-1.c BOATHOUSE.md says ⌘B steps full, icons only, hidden | confirmed | docs/guide/BOATHOUSE.md:221 (cycle removed by e4c450af4, 2026-11-26) | rewrite: "Cmd+B hides or shows the sidebar (Cmd+\ and Ctrl+Cmd+S do the same; View > Hide Sidebar shows Cmd+B)". Drop the three-step cycle sentence. |
| KB-1.d Settings > Shortcuts line omits ⌃⌘S | confirmed | renderer/src/lib/shortcuts.ts:28 `sidebarKeyLabel` says "⌘B (or ⌘\)" | "⌘B (or ⌘\ or ⌃⌘S)" on the Mac, unchanged off the Mac (no ⌃⌘S there). |
| KB-1.e shortcuts sheet row | confirmed | packages/protocol/src/shortcuts.ts:26 row "Mod B / Mod \" | add the Mac-only ⌃⌘S to the key list in the same wording as .d; railHidden.test.ts counts one "Mod B" row, so keep one row. |
| KB-1.f keybindings label | confirmed | shared/keybindings.ts:101 `sidebar2: '... (macOS key)'`, `hidesidebar: '... (second key)'` | `sidebar` "Hide or show the sidebar", `sidebar2` and `hidesidebar` both "(second key)"; keep ids. |
| KB-1.g ⌘B in web pages | keep | webGuard.test.ts:114 (A25 owner decision) | untouched. |

## Decisions (no owner call needed)
- Menu key is the old, familiar one (⌘B). The owner asked for it; DECISIONS.md A25 already keeps ⌘B app-wide in web pages.
- Off the Mac the item shows Ctrl+B (`acc` already hides `Ctrl+Mod` chords off the Mac; ⌃⌘S does not exist there).
- ⌘B inside a document editor or the message-body box stays bold (keynav.ts:105), as the sheet row already says.

## Tests planned
1. src/test/appMenu.test.ts: `view.sidebar` accelerator is `CmdOrCtrl+B`, click replays chord `sidebar`; off the Mac (`mac: false`) still `CmdOrCtrl+B`.
2. Same file: no two items in the whole tree share an accelerator (walk, count duplicates; the existing G-22 test checks only coverage). Exempt list contains `sidebar2` and `hidesidebar`, not `sidebar`.
3. src/test/keynav.test.ts: ⌘B, ⌘\ and (Mac) ⌃⌘S each give `hide-rail`; ⌃⌘S off the Mac does not.
4. src/test/appChords.test.ts: `APP_CHORDS.sidebar === 'Mod+B'`, `sidebar2 === 'Ctrl+Mod+S'`, `hidesidebar === 'Mod+\\'` (all three stay in appChords.ts).
5. shortcuts label test: `sidebarKeyLabel(true)` names ⌘B, ⌘\ and ⌃⌘S; `sidebarKeyLabel(false)` names Ctrl+B and Ctrl+\ only.
6. e2e packages/desktop/e2e/pr/fix-kb-1-cmd-b-menu.spec.ts: ⌘B, ⌘\ (and ⌃⌘S on the Mac) each hide then show the rail; ⌘B is the same inside a web tab (A25).
Each unit test is proved to fail on the parent commit (commit first, check out the parent's source files, run, restore).

## Risks
- Menu click replays `Mod+B` into the window; if focus is in an editor, ⌘B stays bold. The old ⌃⌘S replay hid that case. Mitigation: the menu click already focuses the window body; check in the e2e and, if needed, replay `hidesidebar` (⌘\, works while typing) from the menu click while the item still shows ⌘B. Decide in the build step from the test result.
- Owner-rebound keys (appKeys.ts) are by chord id; a rebound `sidebar` now drives the menu label, a rebound `sidebar2` no longer does. Intended.

## Blocking in review
⌘B doing anything other than hide/show; a second key (⌘\, ⌃⌘S) stops working; a duplicate accelerator; a chord defined outside appChords.ts.

## Owner calls
None.

## Round 1
Commit 2e91bbaf3 (plus any later commit on the branch).

**Changed.** main/appMenu.ts (item is `cmd('sidebar', ...)`; exempt list: `sidebar2` in, `sidebar` out), renderer/lib/shortcuts.ts (`sidebarKeyLabel` names ⌃⌘S on the Mac), protocol/shortcuts.ts (sheet row description names ⌃⌘S; keys stay "Mod B / Mod \"), shared/keybindings.ts (sidebar2 label "(second key)"), docs/guide/BOATHOUSE.md (cycle sentence removed; Cmd+B, Cmd+\ and Ctrl+Cmd+S described; menu shows Cmd+B). appChords.ts untouched.

**Tests.** appMenu.test.ts (item accelerator, replayed chord, exempt list, second keys unshown), keynav.test.ts, appChords.test.ts, shortcuts.test.ts (label per platform, sheet row), e2e/pr/fix-kb-1-cmd-b-menu.spec.ts. Proof: with the parent's appMenu.ts, lib/shortcuts.ts and protocol/shortcuts.ts, the appMenu and shortcuts KB-1 tests fail (2 failures). keynav and appChords tests are guards for behaviour that already worked, so they pass on the parent by design. Unit run after the fix: 54 of 54 pass; typecheck of desktop and protocol clean; `pnpm test:scoped --no-e2e` clean.

**Decisions.** The pre-existing shortcuts.test.ts check "every app chord has a row in CHEAT_SHEET" already failed for `sidebar2` (Ctrl+Mod+S) on build. A "Ctrl Mod S" key cap would read "Ctrl Ctrl S" off the Mac, so that check skips `sidebar2` and a KB-1 test asserts the Mod B row's description names ⌃⌘S instead. The menu click replays chord `sidebar` (as spec'd); the editor-bold risk was not changed. e2e (large-dark): 2 of 2 pass (each key hides then shows the rail; ⌘B in a web tab). The e2e presses keys; the menu click itself is covered by the unit test (it replays `sidebar`).

**Left out.** Nothing.

## Round 2
Review 1 blocker: docs/guide/BOATHOUSE.md:221 had the "- Cmd+, : Settings." bullet glued onto the sidebar bullet.

**Changed.** docs/guide/BOATHOUSE.md (newline restored; Settings bullet on its own line). packages/desktop/src/test/shortcuts.test.ts (new test "KB-1: the guide keeps the sidebar and Settings shortcuts on separate bullets").

**Proof.** Committed fcc7aae0e, then checked out the parent's BOATHOUSE.md: shortcuts.test.ts 6 pass, 1 fail (the new test). Restored; tree clean. With the fix: 7 of 7 pass. `pnpm test:scoped --no-e2e`: 55 of 55 pass.

**Minor items.** The sidebar2 skip in the CHEAT_SHEET check stays (explained in round 1; KB-1 test asserts the row names ⌃⌘S). Merge of build left to the PR step: merge-tree was clean in review.

**Decisions.** None new.

## Round 3
Review 2 blocker: the menu click replayed ⌘B, which keynav ignores in a document editor (bold wins), so View > Hide Sidebar did nothing there.

**Changed.** main/appMenu.ts: the item still shows ⌘B (`cmd('sidebar', ...)`) but its click now replays chord `hidesidebar` (⌘\, handled before the editor check). Tests: appMenu.test.ts asserts the replayed id is `hidesidebar` on and off the Mac; keynav.test.ts new case "with an editor focused, ⌘B stays bold but ⌘\ still hides the sidebar" (.cm-editor and [data-md-editor]). shortcuts.test.ts: the sidebar2 skip became an explicit `NO_OWN_SHEET_ROW` allowlist with the reason (minor item).

**Proof.** Committed 7d4737cb7, checked out the parent's appMenu.ts: appMenu.test.ts 6 pass, 1 fail (the KB-1 click test). Restored; tree clean. The keynav case guards behaviour that already worked (⌘\ in an editor), so it passes on the parent by design.

**Merged** origin/build (clean). **Left out:** an e2e that clicks the menu item with an editor focused (native menus are not driven by Playwright; the unit test pins the replayed chord and keynav pins its result). **Decisions:** replay `hidesidebar`, the option the spec Risks section named.

## Round 4
Merge review blocker: conflict with build in packages/protocol/src/shortcuts.ts (BH-3 added a "Ctrl Mod S" sheet row).

**Changed.** Merged origin/build (a5701f1bb). Kept both sides: KB-1's `Mod B / Mod \` row naming ⌃⌘S, and BH-3's `Ctrl Mod S` row without a third element (so it is not a starter); its text now reads "macOS key; the View menu shows Mod B" because "also on the View menu" became false. shortcuts.test.ts: `NO_OWN_SHEET_ROW` is empty now (BH-3's row covers sidebar2).

**Tests.** typecheck protocol and desktop clean; desktop shortcuts, appMenu, keynav, appChords, railHidden tests 55 of 55; `pnpm test:scoped --no-e2e` 56 of 56; protocol `pnpm test` 222 of 222. No new behaviour, so no new failing-proof test; earlier proofs stand. **Left out:** nothing. **Decisions:** both rows kept, as above.
