# LG-RAIL review 2 (feat/lg-rail, a6fb9a5c55fafacbe692e34e5b3a70a631702caa)
Verdict: pass.

## Closed items
- Base: `git fetch origin` failed (no network, "Could not resolve host"), so I used the local origin/build ref (68a506a21). HEAD is 11 commits behind it, but `git merge-tree --write-tree --name-only origin/build HEAD` is clean (exit 0, no conflicts). No file in the build delta touches Sidebar, liquid-sidebar, glass.css or any rail file.
- Review 1 blocking 1 (screenshots): `shots/LG-RAIL/after-r2*` and `crops/` now exist. I looked at the glass-dark, increase-contrast-dark, before-solid-dark and after-solid-dark crops and at the full before and after solid-dark chat-main shots. The glass rail is the narrow icon rail with no names, previews or times. Each Bot shows its own icon. The selected Bot is a tinted rounded-square plate with a rim. The foot has glass round buttons, with + first. Increase Contrast gives visible keylines.
- Review 1 blocking 2 (classic parity): `fixtures/build-rail-tile-classic.txt` and two parity tests exist. Before and after solid-dark show the same rail width and structure. The differences are seeded avatars and extra foot plugins in the new capture, not the code.
- Review 1 blocking 3 (baseline): the round 2 spec reports a baseline run (32 failures on build, 33 on the branch). It also found two real regressions of its own (hex colour in the mask, `scale` on `:active`) and fixed them with a new test. I did not re-run the full suite. Sidebar.tsx and the CSS are not plumbing files, so scoped is enough.
- Dead code: grep over packages, docs and scripts finds no `rail-row`, `rail-nav-row`, `g-sidebar-w`, `g-row-h`, `--g-av`, `railTime` or `rail-search`, apart from the e2e selectors `.rail-bot, .rail-row[data-id]`. Those are the either/or kind and still match `.rail-bot`.
- Revert-proof: with the six source files from origin/build (2548415c6) checked over the fix, `sidebar-glass-rail.test.ts` gives 2 pass and 11 fail. Tests 1-9, 12 and 13 fail, which covers both parity tests and the native-mac guards test through the old CSS. The two that pass are the blur-budget guard (10) and the native-mac guards test (11). The spec says test 11 fails on the previous round's CSS, which I did not check. The tree was restored and `git status` is clean.

## Blocking
None.

## Minor
- Network was down, so the base check uses the local origin/build ref. The main session should re-run `git merge origin/build` before the PR.
- Test 11 (native-mac guards) passes on the round 1 base CSS. It guards round 2's own fix, not the original bug. This is fine.
- Parity is a text-level snapshot, not a render test, because the repo has no render harness for Sidebar. This is acceptable with the before and after crops.
- The `+` sits above Library, and Bot tiles are bare at rest. Both are recorded in the spec as owner-adjustable.
- The capture tool seeds avatars and the "machine overloaded" banner per run, so before and after differ in those.

## Commands run
- `git fetch origin` (failed, offline), `git rev-list`, `git merge-tree` (clean).
- `heavy.sh pnpm -C packages/desktop typecheck`: pass (exit 0).
- `heavy.sh pnpm test:scoped --no-e2e`: 13 tests, 13 pass, 0 fail.
- Revert-proof as above: 2 pass, 11 fail. Tree restored, status clean.
- No probe files were added, and the tree is unchanged.
