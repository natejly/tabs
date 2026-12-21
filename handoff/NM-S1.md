# NM-S1 handoff (round 6, feat/native-mac-nm-s1, head 15da7dc2a; contains origin/build 64e5c75a4 via merge 00f36b2e3)

Spec: native-mac/NATIVE-MAC.md section NM-S1, Rounds 1 to 6. PR body: prs/NM-S1.md. Reviews: native-mac/reviews/NM-S1-1..4.md, NM-S1-main5.md, NM-S1-int1226.md (round 6 brief).

## State
- Codemod `node scripts/nm-s1-sweep.mjs` (`--check` reports only): after any merge take both sides of a CSS conflict, re-run it.
- Round 6 changed no product code: merged build (clean) and regenerated docs/ui/REFERENCE.md (`pnpm ui:ref`, own commit 15da7dc2a). Rule: any diff to styles.css or ui.tsx needs `pnpm ui:ref` committed.
- Removed tokens (in the regenerated table): `--fs-0`, `--fs-00`, `--fs-1`..`--fs-5`, `--t-28`. Added: `--t-10`, `--t-26`, `--lh-10/11/12/13/15/17/22/26`. git grep for `var(--fs-N` and `var(--t-28` in packages/ and scripts/: no CSS use (hits: a comment in e2e/pr/feat-coding-minimal.spec.ts:128, sweep test input strings, appearance.test.ts object keys).
- WIP snapshot 896fd2b85 (43 CSS files): scanned, only a CSS comment with the word "token"; accepted, no history rewrite.
- Round 5 content (hostpressure.css pill, capture tool --force-pressure, contact sheets) unchanged; see PR body.

## Verified (round 6), logs in audit-1219/shots/NM-S1/logs/nms1-r6-*.log
- uiReference.test.ts x3: 1 pass each (uiref1..3).
- native-mac-guards + design-tokens + nm-s1-layout (unit.log): 57 pass, 4 fail = pre-existing on build (4px grid padding; literal durations <=120ms; composer 48px; status pulses).
- sweep test 11 pass (sweep.log); `--check` 0 files; desktop typecheck clean (tsc.log).
- `pnpm test:scoped --no-e2e` (scoped.log): 116 pass, 6 fail = the six on build (mode labels theme tokens; focus rule accent/warn/bad; 4px grid; durations; composer; status pulses).

## Pitfalls
- zsh does not word-split `$VAR` commands: write the heavy.sh command out in full or use `${=VAR}`.
- Grep tool is not available to workflow agents here; use `git grep` in Bash.
- Scratchpad is shared: use unique log names (nms1-r6-*).
- heavy.sh can wait minutes at pressure; run long jobs in the background.
- Solid theme = 76 px icon rail at every width; glass = 264 px rail.
- Capture tool (audit-1219/native-mac/tools/capture.mjs, not in repo) needs `--secondary-all` for solid palette/confirm/toast; Playwright needs executablePath for chromium_headless_shell-1243.
- Open layout items for NM-G1, G2, H3, J1, E are in the PR body.
