BH-3: build-health drift fixes for guard tests

## Summary
- The webGuard test treats Ctrl+Mod as control+meta, and the cheat sheet gets a "Ctrl Mod S" sidebar row (two elements, so it is not a starter shortcut).
- The composerUi test matches the translated labels `t('Attach')` and `t('Attach files')`.
- `useEvents` in SpokenToolHost, WorkflowTab and WorkflowsPage is gated on `useStreamActive()`, so hidden kept-alive views hold no stream.
- GroupBubble uses `useDismiss` instead of its own outside-press listener; popover classes are renamed off the `-pop` and `-menu` suffixes (`ss-scope-panel`, `pr-hover`).
- stage.css cert details use `--t-12` and no 600 weight; error texts in `delegatemachine.ts` and `movecode.ts` name the page with `SETTINGS_PATHS.codingAgents`.

No audit finding ids: this is build-health drift.

## Tests
- Each guard test fails with build's version of the file and passes with the branch's: webGuard, shortcuts (chord description and starter list), composerUi, hiddenViewsHoldNoStream, uiRatchet (outside-press, -pop and -menu), settingsNames, native-mac-guards G-05 and G-09. Per-test proof is in `audit-1219/qa/fix-BH-3.md`.
- Review 2: `pnpm -C packages/protocol test` 222 of 222 pass.
- Review 2: typecheck of desktop (node and web), protocol and server through heavy.sh, all clean.
- Review 2: `pnpm test:scoped --no-e2e`, three batches (3, 3 and 25 tests), all pass.
- Review 2: desktop guard tests (webGuard, composerUi, shortcuts, hiddenViewsHoldNoStream, uiRatchet, native-mac-guards): 64 tests, 63 pass, 1 fail. The failure is the "no new raw button outside ui/" check on AddressBar.tsx, which fails on build too.
- Round 1 (full desktop suite): 2713 tests, 2690 pass, 23 fail, none in a file this branch changes. These are deferred to the integration check.

## Review
- `audit-1219/qa/reviews/BH-3-1.md` (changes: the new row counted as a starter and broke the protocol test; typecheck and per-test proof missing) and `BH-3-2.md` (pass).
- Passing verdict: review 2, head 76cc46ced. The branch head is 76cc46ced, so it equals the reviewed head.
- At review 2 the branch was 14 commits behind build; none of the 15 changed files changed on build and `git merge-tree` is clean.

## Notes
- The branch holds the commit `def30fb86 WIP snapshot: health-3 (backup 2026-12-20)` as its first commit. The title of that commit is a backup label; squash on merge if you prefer.
- `packages/desktop/i18n/en.json` and the locales' `es.json` are not on this branch (the I18N branch carries them and merges first). The i18n test "every shipped locale has every key" fails until that branch is in.
- Visible changes: the cert dialog's `.web-cert dt` loses font-weight 600 and uses the text color (needed by the G-09 guard), and the shortcuts sheet gains a Ctrl+Cmd+S row. No other behaviour change.
- Merge order: after the I18N branch. Merge build into the branch before merging.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
