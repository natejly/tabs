# KB-1: View > Hide Sidebar shows ⌘B again

## What changed and why
The owner asked to keep the old ⌘B for the sidebar. ⌘B always worked, but since NM-C the View menu item showed ⌃⌘S. Now the item is the `sidebar` chord (⌘B, Ctrl+B off the Mac). ⌃⌘S (`sidebar2`, Mac only) and ⌘\ (`hidesidebar`) stay as second keys the menu does not show, so there is no duplicate accelerator. Chords stay in appChords.ts.

Wording now matches in: Settings > Shortcuts line (`sidebarKeyLabel`), the shortcuts sheet row, the keybindings labels, and docs/guide/BOATHOUSE.md (the removed full / icons-only / hidden cycle sentence is gone).

Findings: KB-1.a to KB-1.f (KB-1.g, ⌘B in web pages, untouched).

## Tests
- appMenu.test.ts: view.sidebar shows CmdOrCtrl+B (mac and not), replays chord `sidebar`; exempt list has sidebar2 and hidesidebar, not sidebar; second keys not shown.
- keynav.test.ts: ⌘B, ⌘\, ⌃⌘S (Mac only) give hide-rail.
- appChords.test.ts: the three chords live in APP_CHORDS.
- shortcuts.test.ts: sidebarKeyLabel names every key per platform; sheet row mentions ⌃⌘S.
- shortcuts.test.ts (round 2): BOATHOUSE.md keeps the sidebar bullet and the "Cmd+, : Settings" bullet on separate lines.
- e2e/pr/fix-kb-1-cmd-b-menu.spec.ts: each key hides then shows the rail; ⌘B in a web tab.

## Owner will notice
View > Hide Sidebar shows ⌘B instead of ⌃⌘S. Clicking it replays ⌘\ so it also works with a document editor or message box focused (⌘B is bold there). Settings > Shortcuts, the shortcuts sheet row and BOATHOUSE.md now name ⌘B, ⌘\ and ⌃⌘S the same way.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
