# GP-2 handoff (round 5, feat/gp-2-general-default, head bbb28d9a6 = merge of origin/build into 78d8c6fa6; a later commit may hold only this note and the spec)

## Round 5 (review GP-2-main5: run the e2e spec on the final head, shots, PR body)
- No product code changed. Test change: e2e/pr/feat-gp-2-general-default.spec.ts (78d8c6fa6) also emulates Increase Contrast and Reduce Transparency with CDP Emulation.setEmulatedMedia (this test window only), asserts matchMedia, and shots the "Off for new Bots" row.
- Merged origin/build (3 commits behind: NM-D1, KB-1, BG desktop logic), clean, merge commit bbb28d9a6. Never rebased.
- PR body (prs/GP-2.md): "until GP-3" replaced by the by-design explanation (prompt.ts "Not connected:" line from registry notEnabled(); GP-3 added a separate repo hint); round 5 and shots section added.
- Spec: qa/fix-GP-2.md Round 5.

## Commands and results (logs in /private/tmp/claude-501/s/466517303421/scratchpad/, head hash on line 1 of each)
- Build: `heavy.sh sh -c 'cd packages/desktop && node scripts/build-canvas-kit.mjs && npx electron-vite build'`: gp2-r5f-build.log, exit 0 (head bbb28d9a6).
- e2e on bbb28d9a6, `HEAVY_SLOTS=2 heavy.sh npx playwright test e2e/pr/feat-gp-2-general-default.spec.ts -c e2e/playwright.config.ts --project <p>` (file BEFORE --project, else playwright reads the file as a project name): small-dark, large-dark, small-light, large-light each 2 of 2 pass: gp2-r5f-e2e3-*.log (shots not copied: macOS cp has no -t) and gp2-r5g-e2e-*.log (shots copied from these).
- Tests (packages/server, tsx --test --test-timeout=120000 optin, ownerstart, corefold): 45 pass 0 fail (gp2-r5f-tests.log).
- Typecheck server and desktop: 0, 0 (gp2-r5f-tc-server.log, gp2-r5f-tc-desktop.log). `pnpm test:scoped --no-e2e`: 46 pass 0 fail (gp2-r5f-scoped.log).
- Earlier on 78d8c6fa6 (before the merge): same all green (gp2-r5-*.log, gp2-r5-e2e2-*.log).
- Shots: audit-1219/qa/shots/GP-2/{templates,connections,connections-contrast,connections-transparency}-{small,large}-{dark,light}.png. Opened: contrast shows hard borders on cards and badges; transparency shows opaque panels; light and dark badge fit at 900x600.

## Pitfalls
- Playwright test-results is wiped each run: copy shots after each project (`cp test-results/*/*.png <dir>/`).
- The tool guard rejects `find -exec cp` and `$VAR` heavy.sh paths split across lines; use literal paths on one command line.
- heavy.sh waits were 10+ minutes at pressure level 2; background plus a log watch.
- Optin test 7 pins the not-enabled line on purpose (decided by design).
- Settings-search placeholder clipping in the connections shots is NM-I1's.
