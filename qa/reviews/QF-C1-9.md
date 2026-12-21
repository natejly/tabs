# QF-C1 review 9 (fix/qa-qf-c1, 8b5a2b765)
Verdict: pass.

## Closed items
- Base: `git rev-list --count HEAD..origin/build` is 0; `git merge-tree --write-tree` clean (no conflict lines).
- G-05: addressbar.css `.wtb-net` font-size is `var(--t-12)`; `--t-12: 12px` in styles.css, so no visual change. No limit changed.
- G-16: WebToolbar.tsx wraps the net switch in `<Tip>` with identical text; the `title=` span is gone. Tip imported from '../ui'. No limit changed.
- Failure proof: checked out 51fe94142 versions of both files, native-mac-guards.test.ts gave 25 pass, 2 fail (G-05, G-16). Restored with git checkout HEAD; status empty.
- Merge of build: 51fe94142 conflict resolution untouched since; round diff is only the two files above (3 lines).
- PR body (prs/QF-C1.md line 24) names the tooltip change and the unchanged text size; no shots needed since size is identical.

## Minor
- The tooltip is now the styled Tip rather than a native tooltip (slightly different look, same text). Named in the PR body. e2e not re-run this round; the change is a wrapper and a CSS value only.

## Commands (all finished)
- Guards via heavy.sh (native-mac-guards, htmlCsp, privatePopupAllow): 48 pass, 0 fail.
- `pnpm -C packages/desktop typecheck` via heavy.sh: exit 0.
- `pnpm test:scoped --no-e2e` via heavy.sh: exit 0 (last group 49 pass, 0 fail).
- Final git status in worktree is empty. No commit, no push.
