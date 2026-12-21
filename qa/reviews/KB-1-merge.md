# KB-1 review merge (fix/kb-1-cmd-b-menu, a3136db29)
Verdict: changes.

Written by the main session at 2026-12-20 about 22:22. Review 3 passed this head. It cannot merge yet: `git merge-tree` against origin/build bf76608f6 reports a content conflict in **packages/protocol/src/shortcuts.ts**. No other file conflicts. KB-1 merges cleanly with the 9 packages of the INT-1223 batch (INT-1, TAB-1, TAB-2, GP-1, GP-3, MA-2, QF-C1, QF-E2, BG-SV1).

## What collides

build changed shortcuts.ts in BH-3: commit 76cc46ced, "BH-3 round 2: Ctrl Mod S cheat-sheet row is not a starter shortcut", merged in 7313d5253. KB-1 changed the same region for the ⌘B menu work.

## Blocking

1. **Merge origin/build into the branch, with a merge commit.** Run `git fetch origin`, then `git merge origin/build`. Never rebase.
   - Resolve shortcuts.ts by reading both sides. Keep BH-3's change: the Ctrl/Mod+S cheat-sheet row is not a starter shortcut. Keep every KB-1 change: the old ⌘B behaviour the owner kept, and its menu item.
   - Do not drop either side's test expectations.
2. **Prove it.** Use heavy.sh with --test-timeout=120000 and the usual isolation (own PORT, TMPDIR, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp; never port 4000 or ~/.boathouse).
   - Run the protocol typecheck and the desktop typecheck.
   - Run KB-1's own tests, the protocol tests that cover shortcuts (git grep the protocol and desktop test folders for shortcuts.ts imports), and BH-3's cheat-sheet test.
   - All must pass. Then push the branch.
3. **Make no other changes in this round.** Update the handoff note P/audit-1219/handoff/KB-1.md as pkg-common.md says.
