# KB-1 handoff (round 4, fix/kb-1-cmd-b-menu, head: see git log; merge commit a5701f1bb plus the note commit)

Spec: P/audit-1219/qa/fix-KB-1.md (rounds 1-4). Reviews: qa/reviews/KB-1-merge.md.

## State
- Rounds 1-3 (reviews passed at a3136db29): View > Hide Sidebar shows Cmd+B (`cmd('sidebar', ...)`, main/appMenu.ts), click replays `hidesidebar` (Cmd+\, works inside editors). sidebar2 (Ctrl+Cmd+S) stays in appChords.ts and is menu-exempt. Docs, Settings label, sheet row, keybinding labels updated.
- Round 4 (merge only): origin/build bf76608f6 merged; one conflict, packages/protocol/src/shortcuts.ts (Layout group, sidebar rows).

## Round 4 decisions
- Kept KB-1's `Mod B / Mod \` row (description names the Mac key Ctrl+Cmd+S, one "Mod B" row for railHidden.test.ts).
- Kept BH-3's separate `Ctrl Mod S` row with no third element (a third element makes it a starter; protocol starters test allows 8 to 10). Its text changed from "also on the View menu" (now false) to "macOS key; the View menu shows Mod B".
- desktop/src/test/shortcuts.test.ts: NO_OWN_SHEET_ROW (KB-1 skip for sidebar2) is now empty, because BH-3's row gives sidebar2 a sheet row; the "every app chord has a row" check covers it again.

## Commands run (all through heavy.sh, logs in $TMPDIR scratchpad kb1-*.log), all pass
- pnpm -C packages/protocol exec tsc --noEmit: exit 0
- pnpm -C packages/desktop typecheck: exit 0
- desktop: tsx --test --test-timeout=120000 src/test/{shortcuts,appMenu,keynav,appChords,railHidden}.test.ts (run with `pnpm -C packages/desktop exec`): 55 pass, 0 fail
- pnpm test:scoped --no-e2e (worktree root): 56 pass, 0 fail
- pnpm -C packages/protocol test: 222 pass, 0 fail
- Failure proofs for rounds 1-3 are in the spec (parent shas there).

## Not verified
- e2e fix-kb-1-cmd-b-menu.spec.ts not re-run in round 4 (no Electron needed for a text-only merge); last passed round 1. Menu click itself is covered only by unit tests (native menus).

## Pitfalls
- protocol package test glob needs `pnpm -C packages/protocol test` (zsh fails on an unmatched src/*.test.ts passed by hand).
- Sheet rows with a third element count as starters.
