# BG-DL review 2 (fix/bg-desktop-logic, ace91f923)
Verdict: pass.

## Base
- `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD` clean.
- Sibling merge-trees: fix/qa-qf-e2 clean (the review-1 conflict in pluginModules.test.ts is gone), feat/native-mac-nm-d1 clean, fix/kb-1-cmd-b-menu clean. feat/native-mac-nm-s1 conflicts only in components/stage.css (not a file of this package).

## Closed items
- Review 1 blocking item 1 (pluginModules.test.ts out of scope): `git diff origin/build HEAD -- packages/desktop/src/test/pluginModules.test.ts` is empty; the only change 296f1e0d2..HEAD is that file (git diff --stat).
- 877, 2063, 2185, 2221, 1777, 307, 2213, 1319 and the 10 already-green names: pass in my run of the 21 owned files (182 tests, 179 pass, 3 fail), /private/tmp/claude-501/rv2-own.log. The 3 failures are the owned-elsewhere names: pluginModules "desktop descriptors keep their registration order" and "surfaces exist for exactly the old panel/settings owners" (QF-E2), popOut "pop-out channel set ..." (NM-S1/NM-D1, desktop:downloadFile). eventsLogic and main (pageCsp) pass.
- Product fixes unchanged since round 1 (296f1e0d2..HEAD touches only pluginModules.test.ts), so review 1's parent proof (SpokenToolHost.tsx, context.tsx, WorktreeSettings.tsx, protocol settings-registry.ts from parent: settingsRegistry "marked once" and spokenToolHost "opens no stream" fail) still stands.
- Read the full product diff: context.tsx emits `entry` once per entry after moments and before applyLive, from the one global stream; bus.ts `on()` returns an unsubscribe, used as the effect cleanup; spoken.ts filters selected Bot, author agent, non-voice_speak, not-done, replay and repeats; DIFF_TOGGLES refactor keeps ids, labels and descriptions one for one; registry rows `models.launch.cursor-cli` and `models.launch.grok` match ProfilesCard's section marks, count tests 359 and 291 match.
- Label "Commands on this computer" matches SettingsSafety.tsx and the i18n files already on build.
- Typecheck: `pnpm -C packages/desktop typecheck` exit 0 (rv2-tc.log); `pnpm -C packages/protocol exec tsc --noEmit` exit 0. No server file changed.
- `pnpm test:scoped --no-e2e`: protocol 6 of 6; desktop 98 tests, 97 pass, 1 fail (popOut, owned by NM-S1/NM-D1), /private/tmp/claude-501/rv2-scoped.log.

## Blocking
None.

## Minor
- popOut "pop-out channel set ..." stays red here; the INT merge with NM-S1/NM-D1 must confirm it goes green.
- r5verify.test.ts asserts only `>=` row count, not each CODE_KEYS chord (the spec planned the stronger form). spokenToolHost.test.ts's first test is a source-text regex; a trailing-space nit remains in it.
- PR body (prs/BG-DL.md) is accurate; it does not mention the "Commands on this computer" label or crewmate-engine.js regeneration, both from the WIP, but neither is a visible change relative to build.

## Commands run
- git fetch origin; rev-list; merge-tree against origin/build and four sibling branches.
- Owned files: pnpm exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 <21 files> via heavy.sh (script /private/tmp/claude-501/rv2-run.sh): 179 of 182.
- desktop typecheck, protocol tsc, test:scoped --no-e2e: as above.
- No probe files written; git status clean. The full desktop suite was not run (no core plumbing file from the pkg-common list changed; context.tsx gained one emit line covered by the source test).
