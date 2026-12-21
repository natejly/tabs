# NM-C review 2 (PR #1777): pass

Prior blocking issue (duplicate accelerators): fixed. In after/menu.json, a scan of visible items finds no repeated accelerator. Cycle Layouts keeps Shift+Cmd+B; both Always Show Bookmarks Bar items show none. Inspect Elements shows none; Copy PR Link keeps Opt+Cmd+C. appMenu.test.ts adds "no accelerator repeats across the visible menu items".

Shots: only the window shot chat-main__glass-light exists (no solid or dark variants; none applies, the rows are menu-only). It shows no regression. The menu is covered by the menu.json dump.

Minor:
- File lists "Close Window" twice (Cmd+W, which flips by state, and Shift+Cmd+W). Finder does the same pairing, fine.
- Top-level order in the dump is Tabs, File, Edit, View, History, Bookmarks, Go, Tab, Window, Help; the PR body lists a different order.
- The after shot set is a single variant; menu look is device-untested (stated in the PR).
- after/_failed/console.log has two 400 resource errors, unrelated to the menu.
