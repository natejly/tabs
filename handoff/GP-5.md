# GP-5 handoff (round 7, feat/gp-5-prs-in-coding, head 354a3c65f; no code change in round 7, verification only)

## Round 7 (verification of review 6 blocking 1)
- out/ was built 06:12 by round 6 through heavy.sh, after the CSS commit 98145e3e0 (06:04); renderer sources unchanged since, so no rebuild (queue was long). Checked the built CSS holds the env-name ellipsis and dp-prs rules.
- Spec, 4 projects (large-dark, large-light, small-dark, small-light): 4 passed, 38s (scratchpad/gp5r7/e2e.log).
- Failure proof in built CSS only (backups scratchpad/gp5r7/*.orig, restored and cmp-verified): env-picker back to flex none and no ellipsis: small-dark and large-dark fail, envCut true (proof.log). Separately dp-prs selector renamed: both fail at the Details row check line 102 (proof2.log).
- Not done: merge of origin/build (63 behind, merge-tree clean) and NM-S1 ordering are main-session calls; no new commit.

# (older) round 6

## Files and why
- claude-code/tab/surfaces.ts `canPr`; tab/CodeSessionTab.tsx `views`; sessions/SessionsPanel.tsx + sessions.css `ss-pages`; pulls/palette.ts (new), issues/palette.ts: unchanged since round 4/5 (see fix-GP-5.md).
- tab/tab.css: `.ct-actions` nowrap; first row wraps; round 6: `.ct-head .env-picker` shrinks (flex 0 1 auto, min-width 0), `.env-name` ellipsis, icon/hint flex none.
- tab/details.css (round 6): Pull requests rows (`[data-testid="dp-prs"] > .dp-row`) height auto, wrap, label/input flex 1 1 12ch.
- renderer/src/styles.css (round 6): 6 design-test fixes (see spec Round 6). Tests: design-qa, design-tokens, nm-s1-layout updated; e2e spec has `envCut` and the Details row check.

## Verified (logs in /private/tmp/claude-501/s/466517303421/scratchpad/)
- Build gp5r6-build.log; spec 4 projects pass gp5r6-e2e2.log.
- Failure proof (built CSS patched: env-picker back to flex none, no env-name rule, dp-prs selector renamed): small-dark and large-dark fail, gp5r6-proof.log (Details row) and gp5r6-proof2.log (envCut). Restore from gp5r6/index.css.orig and gp5r6/cst.css.orig (files under packages/desktop/out/renderer/assets, ignored).
- Unit proof: fa67a3ffe styles.css+tab.css, 4 fail (gp5r6-unitproof.log). Unit after: 51 pass (gp5r6-unit.log).
- Typecheck desktop exit 0 (gp5r6-tc.log). `pnpm test:scoped --no-e2e`: 133 pass, 0 fail; second suite 11 pass (gp5r6-scoped2.log).
- Shots: audit-1219/shots/gp-5/after-r6/ with MANIFEST.md; scratch config gp5r5/ (shots.spec.ts, GP5_WIDE=1 GP5_OUT=<dir>).

## Not verified / left
- Glass off gives a 668 px panel at 760x480, glass on 488: app layout, not changed; 488 probe crops included.
- NM-S1 (eda13ce37) unmoved; if it moves, merge it. Its own head still has the 6 red tests unless it adopts these fixes (merge conflict likely in styles.css lines).

## Pitfalls
- heavy.sh queue long at level 2; run long jobs in background and poll the log. A foreground `timeout 590` can kill the scoped run.
- details.css loads lazily: its rules are in the CodeSessionTab-*.css chunk of the build, not index-*.css.
- The design tests report only the first offender; scan all with scratchpad/offenders.mjs.
