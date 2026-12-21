# P18 Keybinding rules, rebinding page and default set (feat/parity-p18, PR #1624), full pass

Built in the first pass: keybinding rules (settings.keybindings, last rule per command wins, "-id" unbinds), renderer rule engine, Settings > Keybindings rebind rows with conflict note and Reset, F6 / Shift+F6, Shift+F10.

Built in this pass:
- threads-projects-44: `when` is now a real expression (`!`, `&&`, `||`, parentheses; flags typing, terminal, editor, web, modal, composer, sidebar, chat, stage), validated on the page and on the server. "Edit as JSON" on the Keybindings page is the keybindings file (settings.keybindings, up to 200 rules).
- threads-projects-45: search, per-row condition field, Unassign, Reset, Reset all, conflict note, Edit as JSON.
- threads-projects-46: new default chords F2 (rename) and Mod+Shift+Enter (send and next Bot); thread find stays on Mod+F (rebinding "find" moves both page find and thread find); cheat sheet rows for F6, Shift+F6, F2, Shift+F10, Mod+Shift+Enter.
- threads-projects-50: F2 renames the focused Bot, crew or pinned site (inline rename box); F6 and Shift+F6 and the other rebound keys are now also taken from web pages and frames.
- desktop-shell-22: F6 / Shift+F6 cycle works from web pages and frames (main forwards the chord).
- settings-misc-25 (keybindings half): rebinds reach main: pages and frames forward the new key (old one stays with the page), menu bar accelerators show the new key or none (main/appKeys.ts applyChords, menuLogic remapAccelerators).

Left out:
- threads-projects-46 stash-draft chord: reason 4, P112 (prompt stash) has no merged PR (`gh pr list --state all --head feat/parity-p112` is empty); it adds its chord to APP_CHORDS/EXTRA_CHORDS and appears on the page automatically.
- settings-misc-25 SnapShots page: reason 4, P58 owns it, no merged PR (`--state merged --head feat/parity-p58` is empty).
- A separate keybindings.json on disk: the setting is the file (Edit as JSON); no separate path exists to open.

Settings added: `keybindings` default `[]` (first pass; server validation now allows parentheses in `when`).

QA later: rebind Mod+K to Mod+J, check a web page forwards Mod+J not Mod+K and the menu shows it; F2 on a focused crew, site and Bot row; Mod+Shift+Enter sends and moves to the next Bot; `when` like `!typing && (web || terminal)`; Edit as JSON with a bad rule; F6 from inside a web page.
Known red: webGuard.test.ts "stay with the page" fails on build (history Mod+Y is a chord), listed in baseline test-desktop.log.
