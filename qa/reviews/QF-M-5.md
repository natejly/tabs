# QF-M review 5 (fix/qa-qf-m, 0d678cea1)
Verdict: changes.

## Closed items
- Review-4 blocking item (no UI screenshots): partly closed. All 6 after screenshots in audit-1219/prs/screens/QF-M/ opened and checked (approved, unapproved, approved-after; small 900x600 and large 1600x1000, dark). The long command wraps, the Approve button sits below the hint, nothing clips or overlaps, no control is pushed out of the window. The Layout field sits right below and is unaffected.
- Diff 29d63608a..HEAD is the new e2e spec plus screenshots only; no source change since review 4, so the sec-7-07/08/09 closures from reviews 3 and 4 stand.
- Server tsc clean (/private/tmp/qfm7/tsc.log, srv 0). Desktop tsc -p tsconfig.web.json clean (tscd.log, dsk 0).
- `pnpm test:scoped --no-e2e`: 108 tests, 107 pass, 1 fail ("audit: a wake the parent refuses for now ..." in delegate.test.ts, a known load flake). Re-run alone with --test-timeout=120000: 38/38 pass (/private/tmp/qfm7/deleg.log).

## Blocking
1. **Stale base.** HEAD is 63 commits behind origin/build (fetched today). `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree id only), but build changed the same plugin: claude-code automove.ts, goal.ts, index.ts, policy.ts, prompts.ts, routes.mcpapps.ts, startengines.ts, ownerstart.test.ts, plus protocol/src/index.ts (+16) and routeclass.test.ts (+2), which this branch also edits. The screenshots, scoped tests and typechecks were taken on the old base. Fix direction: git merge origin/build, re-run tsc (server, desktop, protocol), `pnpm ui:ref` if the renderer files changed, `pnpm test:scoped --no-e2e`, and re-run the e2e spec on the merged head.
2. **Not verified: smallest window the app allows.** window.ts:143-144 sets minWidth 760, minHeight 480. The "small" shots are 900x600 (spec `size.width < 1000`). pkg-review.md requires the smallest window. Fix direction: capture the three states at 760x480 (add a size to the spec or a one-off capture), check the long command, hint and button for clipping, and add the paths to the PR body.
3. **Not verified: the added e2e spec was not run by me.** It needs the canvas-kit and electron-vite build (about 15 minutes of heavy.sh waits). It should be run on the merged head (item 1), small and large. I only viewed the fixer's screenshots.

## Minor
- queueSetupActions stage text (runner.ts ~1776) still says actions run right after the agent starts, though unpinned ones are skipped.
- contract.test.ts (e) import closure is red on build too; this branch adds 13 schedtools.ts:39 lines.
- Pins are kept when the switch is turned off (harmless).
- The e2e spec has dead code (`sc` variable, `void sc`) in noClip, and its pane-overflow check only works if the selectors `.settings-page, .set-body, main` match.
- Unrelated, seen in shots: "Repositories" row renders "qfm-large-darkthe project folder" with no gap; the settings search placeholder is truncated at 900 wide. Not this package.

## Commands
All through heavy.sh, node 22.23.5, logs in /private/tmp/qfm7/ (tsc.log, tscd.log, scoped.log, deleg.log). Probe files: none created. git status clean at 0d678cea1.
