GP-1: coding scope hook for tab kinds and the Coding Actions menu

## Summary
- **Finding 1:** a tab kind can declare which family it belongs to (`TabKind.scope`), read through the new `lib/tabScope.ts` (`scopeOf`, `frontScope`, `useFrontScope`). No coding names appear in `tabKinds.ts` or `tabScope.ts`.
- **Finding 2:** `code`, `codeview`, `pulls`, `issues`, `issue` and the Sessions pane declare scope `coding`. One predicate (`isSessionItem`) and one reader (`frontSessionId`) replace the hand checks in the menu state, the palette and the session chords.
- **Finding 4:** `MenuState` gains `scope` and `sessionFront`; `parseMenuState` drops a number, an object, an over-long string and an odd charset.
- **Finding 3:** six Coding Actions items are enabled only when a session tab is current. Switch Workspace Mode is enabled by scope `coding`, because the start box in the Sessions pane handles it (review round 1 fix).
- No key or menu action changes.

## Tests
- New or changed: `tabScope.test.ts`, `menuState.test.ts` (old answers pinned per kind), `appMenu.test.ts`, and `e2e/pr/feat-gp-1-coding-scope.spec.ts`.
- Fail-without-fix: round 1, `appMenu.ts` and `menuState.ts` from 2548415c6 gave 20 tests, 6 pass, 14 fail. Round 2, `appMenu.ts` from 7587faa53 gave 7 pass, 1 fail (the Coding Actions items test).
- Review 2 run: probe plus appMenu, menuState and tabScope, 24 tests, all pass.
- `pnpm -C packages/desktop typecheck`: exit 0.
- `pnpm test:scoped --no-e2e`: 25 tests, 25 pass, 0 fail.

## Review
- `audit-1219/qa/reviews/GP-1-1.md`: round 1, verdict changes. Blocking: Switch Workspace Mode was greyed in the Sessions pane, which broke "nothing a key or menu item does changes".
- `audit-1219/qa/reviews/GP-1-2.md`: round 2, verdict pass, no blocking items, covering 7ac73e8ed90a86059154e65c13da607da227d641.
- The branch head is 7ac73e8ed, which equals the head the passing review covered.

## Notes
- **Merge `origin/build` first.** The branch is 11 commits behind `build` (base 2548415c6, build is 68a506a21). The review found the merge clean, and no build commit touches the menu, tab kinds, session keys, model picker or start box.
- Owner will notice: Go > Coding Actions items are greyed unless a coding session tab is current, except Switch Workspace Mode, which is live anywhere in the coding scope. Keys are unchanged. No screenshots (a native menu state, no renderer change).
- Minor, left open: Switch Workspace Mode is also enabled on a session, PR or Issues page where no handler is mounted, so the click does nothing there (it was always enabled before). `sessionFront` ignores `stage.shown`, as `SessionKeys` does. The kind-registration pin test uses stubs.
- The e2e spec was not run in review (no Electron launch); the fixer reports it, and the e2e should be run before merge.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
