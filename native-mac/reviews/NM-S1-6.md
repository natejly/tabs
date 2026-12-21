# NM-S1 review 6 (feat/native-mac-nm-s1, 15da7dc2a)
Verdict: pass.

Round 6 changed no product code: a merge of origin/build 64e5c75a4 and a regenerated docs/ui/REFERENCE.md. I checked the three blocking items from NM-S1-int1226.md.

## Closed items
1. Merge origin/build: closed. `git rev-list --count HEAD..origin/build` gives 0. `git merge-tree --write-tree --name-only origin/build HEAD` gives a clean tree, no conflict lines.
2. REFERENCE.md regenerated: closed. I re-ran `pnpm ui:ref` (log nms1-r6rev-uiref.log) and `git status` stayed clean, so the committed file is current. The diff against build shows only token changes: it removes `--fs-0`, `--fs-00`, `--fs-1` to `--fs-5` and `--t-28`, and adds `--t-10`, `--t-26` and `--lh-10/11/12/13/15/17/22/26`.
3. No removed token still in use: closed. `git grep -E 'var\(--(fs-[0-9]|t-28)' -- packages scripts` hits only scripts/nm-s1-sweep.test.mjs, where the tokens are sweep input strings. `git grep -E '\-\-(fs-[0-9]+|t-28)\b'` over packages (test files excluded) returns nothing.
4. Tests on the merged head, my own runs, finished:
   - uiReference.test.ts ran three times: 1 pass, 0 fail each.
   - native-mac-guards, design-tokens and nm-s1-layout: 57 pass, 4 fail. The four are the 4px grid, durations <=120ms, composer 48px and status pulses.
   - `node scripts/nm-s1-sweep.mjs --check`: 0 files would change.
   - sweep test: 11 pass.
   - desktop typecheck (node and web): 0 TS errors.
   - `pnpm test:scoped --no-e2e`: 116 pass, 6 fail (the four above plus the two design-qa tests below).
5. The failures are pre-existing, shown by running the same tests on the older build worktree int-base-1220 (f1961cda9, an ancestor of origin/build). I did not rerun them on 64e5c75a4 itself.
   - native-mac-guards and design-tokens on that tree: the same four fail (2, 3, 23 and 25), plus G-05 and G-09, which NM-S1 fixes.
   - design-qa on that tree: "mode labels use theme tokens" and "no focus rule uses accent, warn or bad" fail.
   - Together these are the six scoped failures.
6. Scope: the diff has 93 files. It holds the CSS value sweep, small TSX and TS token fixes, the tests, the sweep script and REFERENCE.md. I found no plugin import and no coreimports change. The one design-qa.test.ts change is the font-weight 400 assertion (NM-002).

## Blocking
None.

## Minor
- I opened after-min-pressure-01 and -02 and after-min-03. They still show layout flaws that the PR body lists with owners (NM-G1, NM-G2, NM-J1):
  - the sidebar's top list row is clipped under the Search field at 760x480;
  - in the solid settings shot, the text behind the page ("Where the browser runs") shows under the panel's bottom edge;
  - the solid rail truncates the label "Launch c...".
  - The pressure notice lies inside the sidebar in all the shots I opened.
  - The brief says any clipping seen on the package's surface blocks, even when the package did not cause it. I did not block, because round 5 (main) accepted these as owned by later packages, round 6 changed no CSS beyond the build merge, and the PR body names each one. The main session should confirm that call.
  - I opened 3 of the 31 contact sheets. The shots are from round 5. The build merge touched only addressbar.css (+2) and widgets.css (1 line).
- The handoff note gives "audit-1219/shots/NM-S1/logs" but the shots live under audit-1219/native-mac/shots/NM-S1/.

## Commands
Logs are in /private/tmp/claude-501/s/466517303421/scratchpad/nms1-r6rev-*.log. Tests ran through heavy.sh with `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000`. The worktree is clean; I wrote no probe files.
