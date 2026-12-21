# BG-DD review 1 (fix/bg-desktop-design, 1915df086)
Verdict: changes.

## Blocking

1. **Stale base, conflicts with origin/build.** The branch is 34 commits behind origin/build (git rev-list --left-right --count origin/build...HEAD gives 34 3). `git merge-tree --write-tree --name-only origin/build HEAD` reports CONFLICT (content) in:
   - components/stage.css
   - plugins/claude-code/sessions/ScopeMenu.tsx
   - plugins/claude-code/sessions/sessions.css
   - plugins/claude-code/tab/ModelChip.tsx
   - plugins/pulls/PrDetail.tsx
   - plugins/pulls/PrLink.tsx
   - plugins/pulls/pulls.css
   - test/composerUi.test.ts

   Build has moved on in the same files (for example composerUi.test.ts has newer commits def30fb86, fe59f72f6). The spec's claim "0 behind origin/build" is no longer true.
   Fix direction: git merge origin/build, resolve every file keeping both sides, then re-run the 12 owned names, the ratchet baseline counts (new raw buttons or popovers from build may exceed the ceilings) and the typecheck.

2. **Not verified: owned tests, typecheck, test:scoped.** My run of design-tokens, design-qa, uiRatchet, composerUi and native-mac-guards through heavy.sh never got a slot in about 20 minutes (pressure level 2, cap reached). I do not pass on a check I did not see finish. The fixer's numbers (74 pass; scoped 67 pass) are unconfirmed, and they are for the stale base anyway. They must be re-proved on the merged tree.

3. **Not verified: no screenshots.** The spec says none were taken, so the 17-file Button migration (address bar chip, bookmark star, bookmarks bar, composer banners and stash, composer "+", toast actions, PR rows, sessions scope menu) has no visual proof. The brief requires every after screenshot to be opened, including the smallest window, Increase Contrast, Reduce Transparency, and any banner or notice. prs/BG-DD.md exists, but the spec lists no screenshot paths. Fix direction: capture before and after through Playwright (fake provider, port 48xxx, temp data root), list the paths in the PR body.

4. **Not verified: failure-without-fix proof** for the added edits. The spec's list (composer "+", literal durations, raw button, outside-press, -pop/-menu, G-05, G-09) was not re-run by me. After the merge, repeat it: git checkout <parent> -- <source files>, run, restore.

## Minor

- The `var(--dur-*, 160ms)` fallback style stays in plugins/*.css and components/*.css outside the guard. This is acknowledged in the spec and is fine.
- The 19th full-suite failure (mdInplaceRoundtrip timing) is called a load flake in the spec. Re-check on the merged tree.
- The composer test rename ("faint-fill focus, 28px radius-8 buttons") is justified by DECISIONS.md and fd5408314. I accept it in principle, since the test asserts no border-color in any :focus-within rule.

## Commands run

- git fetch origin; git rev-list --left-right --count origin/build...HEAD gives 34 3.
- git merge-tree --write-tree --name-only origin/build HEAD: conflicts as listed.
- git diff --stat origin/build...HEAD: 36 files, +124/-110.
- tsx --test of the 5 owned test files through heavy.sh: queued about 20 minutes, never admitted. No probes written, so the tree is untouched. Not committed or pushed.
