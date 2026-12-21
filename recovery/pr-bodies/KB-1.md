KB-1: View > Hide Sidebar shows Cmd+B again

## Summary
- The owner asked to keep the old Cmd+B for the sidebar. Cmd+B always worked, but since NM-C the View menu item showed Ctrl+Cmd+S. The item is now the `sidebar` chord (Cmd+B, Ctrl+B off the Mac) (KB-1.a).
- Ctrl+Cmd+S (`sidebar2`, Mac only) and Cmd+\ (`hidesidebar`) stay as second keys the menu does not show, so there is no duplicate accelerator. Chords stay in `appChords.ts` (KB-1.b).
- The menu item shows Cmd+B but its click replays Cmd+\, so it also works while a document editor or message box is focused (there Cmd+B is bold).
- Wording now agrees in four places: the Settings > Shortcuts line (`sidebarKeyLabel`), the shortcuts sheet row, the keybinding labels (`sidebar2` is "(second key)"), and `docs/guide/BOATHOUSE.md` (the removed full / icons-only / hidden cycle sentence is gone) (KB-1.c to KB-1.f).
- KB-1.g (Cmd+B inside web pages) is untouched; `webGuard` is not in the diff.
- Merged build once (conflict in `packages/protocol/src/shortcuts.ts` with BH-3): kept the `Mod B / Mod \` row (its text names Ctrl+Cmd+S) and BH-3's separate `Ctrl Mod S` row, reworded to "macOS key; the View menu shows Mod B", with no third element so it is not a starter.

## Tests
- `appMenu.test.ts`: `view.sidebar` shows CmdOrCtrl+B (mac and not) and its click replays `hidesidebar`; `sidebar2` and `hidesidebar` are menu-exempt, `sidebar` is not; no duplicate accelerator.
- `keynav.test.ts`: Cmd+B, Cmd+\ and Ctrl+Cmd+S (Mac only) give hide-rail; in `.cm-editor` and `[data-md-editor]` Cmd+B gives null (bold) and Cmd+\ gives hide-rail.
- `appChords.test.ts`: the three chords live in APP_CHORDS.
- `shortcuts.test.ts`: `sidebarKeyLabel` names every key per platform; the sheet row mentions Ctrl+Cmd+S; BOATHOUSE.md keeps the sidebar bullet and the "Cmd+, : Settings" bullet on separate lines. The earlier `sidebar2` skip is gone because BH-3's row covers it.
- `e2e/pr/fix-kb-1-cmd-b-menu.spec.ts`: each key hides then shows the rail; Cmd+B in a web tab.
- Failure proofs: the appMenu KB-1 test fails on the parent `appMenu.ts` (6 pass, 1 fail); reviews 1 to 3 recorded the other parent proofs.
- Review 4 (head): `pnpm test:scoped --no-e2e` 58 pass, 0 fail (56 plus a 2-test probe, since removed); protocol `tsc --noEmit` and `pnpm -C packages/desktop typecheck` exit 0. Fixer run: shortcuts, appMenu, keynav, appChords and railHidden tests 55 pass; `pnpm -C packages/protocol test` 222 pass.

## Review
- `audit-1219/qa/reviews/KB-1-1.md` (changes: BOATHOUSE.md line break lost), `KB-1-2.md` (changes: menu click replayed Cmd+B, ignored in editors), `KB-1-3.md` (pass at a3136db29), `KB-1-merge.md` (changes: conflict with BH-3), `KB-1-4.md` (pass, covering head a5701f1bb).
- The branch head is a5701f1bb, so it equals the passing review's head. At review 4 the branch was 0 behind origin/build and merge-tree was clean.

## Notes
- The e2e spec was not run in rounds 2 to 4 (needs Electron; last passed round 1). The menu click itself is covered by unit tests only.
- Minor, open: the click replays the effective `hidesidebar` chord, so if the owner rebinds or unbinds it in Settings > Shortcuts, View > Hide Sidebar follows or does nothing. A follow-up could replay the default Mod+\ here.
- Minor, open: BOATHOUSE.md says Cmd+B hides the sidebar without the "bold wins in an editor" caveat the sheet row has.
- Owner-visible: View > Hide Sidebar shows Cmd+B instead of Ctrl+Cmd+S; Settings > Shortcuts, the sheet row and BOATHOUSE.md name Cmd+B, Cmd+\ and Ctrl+Cmd+S the same way.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
