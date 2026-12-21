# GP-1: the coding scope hook

## What changed and why
A tab kind can now declare which family it belongs to (`TabKind.scope`, read through `lib/tabScope.ts`), and the macOS Go > Coding Actions items follow the state instead of always being enabled. No key or menu action changes.

- Generic hook: `scope` on `TabKind`; `scopeOf`, `frontScope`, `useFrontScope`. No coding names in either file.
- `code`, `codeview`, `pulls`, `issues`, `issue` and the Sessions pane declare scope `coding`.
- One predicate for "a session tab" (`isSessionItem`) and one reader (`frontSessionId`), used by the menu state, the palette and the session chords.
- `MenuState` gains `scope` and `sessionFront`; six Coding Actions items are enabled only when a session tab is current; Switch Workspace Mode is enabled by scope `coding`, because the start box in the Sessions pane handles it (review round 1).

Findings 1 to 4 in audit-1219/qa/fix-GP-1.md.

## Tests
tabScope.test.ts, menuState.test.ts (old answers pinned per kind), appMenu.test.ts additions, e2e/pr/feat-gp-1-coding-scope.spec.ts. Parent checkout of appMenu.ts and menuState.ts: 14 of 20 fail. With the fix: 22 of 22 pass.

## Behaviour the owner will notice
Go > Coding Actions items are greyed out unless a coding session tab is current, except Switch Workspace Mode, which is live anywhere in the coding scope (Sessions pane included). Keys unchanged.

## Screenshots
None (a native menu state; no renderer UI change).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
