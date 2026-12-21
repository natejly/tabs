BG-DL: desktop unit tests green

## Summary
- Brings the BG-DL desktop unit tests (22 baseline names) to green, except three owned by other open packages (QF-E2: two pluginModules tests; NM-S1/NM-D1: the popOut `downloadFile` test).
- Stale tests updated to the decisions: codeTimeline sample note (877), cheat-sheet row count (2063), the 15 T3 Settings pages per DECISIONS.md S1 (2185), the settings-registry scanner reading the `setting:` key form (2221), the import resolver knowing `.js` to `.ts` and `?raw` (1777), and webGuard (307, already fixed by build).
- Product (1319): SpokenToolHost no longer holds a second event stream. `context.tsx` emits a generic bus event `entry` from the window's one global stream; `plugins/voice/spoken.ts` filters the selected Bot's own finished `voice_speak`, no author agent, created after mount, played once.
- Product (2221): the five Diff toggles in coding settings carry their registry ids as `setting` keys; the Cursor and Grok environment sections (`models.launch.cursor-cli`, `models.launch.grok`) are registered in the settings registry (+2 rows, count tests 359 and 291).
- 2213 (server messages naming a removed page) was already fixed by build.
- Also carried from the WIP snapshot: regenerated `crewmate-engine.js`, a type fix in ModelSelect, `getServerSnapshot` in swrCell, and the "Commands on this computer" label. None is a visible change relative to build.

## Tests
- New: `packages/desktop/src/test/spokenToolHost.test.ts` (2 tests).
- Product proof: with `SpokenToolHost.tsx`, `context.tsx`, `WorktreeSettings.tsx` and protocol `settings-registry.ts` taken from the parent, settingsRegistry "marked once" and spokenToolHost "opens no stream" fail (2 fail, 10 pass); restored, they pass.
- Review 2, 21 owned files via `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test`: 182 tests, 179 pass, 3 fail (the three owned elsewhere).
- `pnpm -C packages/desktop typecheck` and `pnpm -C packages/protocol exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e`: protocol 6 of 6; desktop 98 tests, 97 pass, 1 fail (popOut `downloadFile`, owned by NM-S1/NM-D1).
- The full desktop suite was not run (no core plumbing file in the pkg-common list changed).

## Review
- `audit-1219/qa/reviews/BG-DL-1.md`: verdict changes (blocking: an out-of-scope `pluginModules.test.ts` edit that conflicted with QF-E2).
- `audit-1219/qa/reviews/BG-DL-2.md`: verdict pass, covering head ace91f923. Round 2 restored that file to build. The branch head is ace91f923, so it equals the reviewed head. Base current with origin/build; merge-tree clean, also against QF-E2, NM-D1 and KB-1 (NM-S1 conflicts only in `components/stage.css`, not a file of this package).

## Notes
- Still red here by design: pluginModules x2 (QF-E2) and popOut `desktop:downloadFile` (NM-S1/NM-D1). The integration merge must confirm they go green.
- Minor, left open: `r5verify.test.ts` asserts only a `>=` row count rather than each chord; the first `spokenToolHost` test is a source-text check.
- Behaviour the owner will notice: a Bot's "read that out loud" still plays, with one fewer permanent connection per window; Settings search now finds the Cursor and Grok environment sections.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
