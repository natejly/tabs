export const meta = {
  name: 'resume-r1',
  description: 'Resume round 1: finish, fix and adversarially review the open QA-fix, native-Mac and language packages, and spec and build the new QA packages',
  phases: [
    { title: 'Spec', detail: 'verify findings and write specs for new packages', model: 'sonnet' },
    { title: 'Fix', detail: 'build or fix each package in its own worktree', model: 'sonnet' },
    { title: 'Review', detail: 'independent adversarial review of each package', model: 'sonnet' },
  ],
}

const P = '/Users/natejly/Desktop/personal-agent'
const B = P + '/audit-1219/recovery/briefs'
const NOTES = P + '/audit-1219/recovery/PACKAGES-R1.md'
const QR = P + '/audit-1219/qa/reviews/'
const NR = P + '/audit-1219/native-mac/reviews/'
const IR = P + '/audit-1219/i18n/reviews/'
const MAX_REVIEWS = 4

// start: 'spec' (new package), 'fix' (fix round first) or 'review' (review first).
// fixRound and reviewNo continue each package's existing numbering.
const PKGS = [
  { id: 'QF-A', wt: 'qf-qf-a', branch: 'fix/qa-qf-a', spec: 'qa/fix-QF-A.md', start: 'fix', fixRound: 12, reviewNo: 12, reviewDir: QR, lastReview: QR + 'QF-A-int1224.md' }, // review 11 passed 398b27ed1 (PR #1767); INT-1224 found exec-argv.test.ts outdated by sec-6-06 (2026-12-21 02:35)
  { id: 'QF-A2', wt: 'qf-qf-a2', branch: 'fix/qa-qf-a2', spec: 'qa/fix-QF-A2.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR }, // stacked on QF-A; started by dag-r1 when QF-A passes (2026-12-20 22:45)
  { id: 'QF-C1', wt: 'qf-qf-c1', branch: 'fix/qa-qf-c1', spec: 'qa/fix-QF-C1.md', start: 'fix', fixRound: 9, reviewNo: 9, reviewDir: QR, lastReview: QR + 'QF-C1-int1223.md' }, // review 8 passed 1b135b238; INT-1223 found guards G-05 and G-16 (2026-12-21 00:32)
  { id: 'QF-F2', wt: 'qf-qf-f2', branch: 'fix/qa-qf-f2', spec: 'qa/fix-QF-F2.md', start: 'fix', fixRound: 2, reviewNo: 2, reviewDir: QR, lastReview: QR + 'QF-F2-1.md' },
  { id: 'QF-G', wt: 'qf-qf-g', branch: 'fix/qa-qf-g', spec: 'qa/fix-QF-G.md', start: 'review', fixRound: 2, reviewNo: 1, reviewDir: QR },
  { id: 'QF-F1', wt: 'qf-qf-f1', branch: 'fix/qa-qf-f1', spec: 'qa/fix-QF-F1.md', start: 'fix', fixRound: 5, reviewNo: 5, reviewDir: QR, lastReview: QR + 'QF-F1-merge.md' }, // review 4 passed efc799676; merge round for the http.ts OWNER_SETTINGS_KEYS conflict with build 2b054bbe1 (2026-12-21 00:37). Review 5 passed 69fe66b41 (wf_3ce72ebc-dc5, 01:40); leftover-failure check wf_0e45ceee-ae8.
  { id: 'NM-A2', wt: 'nm-a2', branch: 'feat/native-mac-nm-a2', spec: 'native-mac/NATIVE-MAC.md (section NM-A2)', start: 'fix', fixRound: 2, reviewNo: 1, reviewDir: NR },
  { id: 'I18N', wt: 'i18n-langs', branch: 'feat/i18n-languages', spec: 'i18n/LAYOUT.md', start: 'review', fixRound: 2, reviewNo: 1, reviewDir: IR },
  { id: 'QF-E2', wt: 'qf-qf-e2', branch: 'fix/qa-qf-e2', spec: 'qa/fix-QF-E2.md', start: 'fix', fixRound: 2, reviewNo: 2, reviewDir: QR, lastReview: QR + 'QF-E2-merge.md' }, // review 1 passed at f80729d6e; round 2 merges build (http.ts conflict with QF-E1), 2026-12-20
  { id: 'QF-B', wt: 'qf-qf-b', branch: 'fix/qa-qf-b', spec: 'qa/fix-QF-B.md (write it in round 1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BH-3', wt: 'health-3', branch: 'fix/build-health-3', spec: 'qa/fix-BH-3.md (write it in round 1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'QF-I', wt: 'qf-qf-i', branch: 'fix/qa-qf-i', spec: 'qa/fix-QF-I.md', start: 'fix', fixRound: 5, reviewNo: 5, reviewDir: QR, lastReview: QR + 'QF-I-main5.md' }, // review 4 passed 67e4b05d6 (wf_fabb07b2-c0d); main-session round 5 for the daily-pause and import-dedupe items (2026-12-21 00:19). Review 5 passed e912bd2f8 (wf_75e20df3-3b5, 00:48). Earlier: // review 2 passed ee6274d5c; INT-1222 found the i18n key and the G-23 clash with NM-A2 (2026-12-20 21:30)
  { id: 'QF-J', wt: 'qf-qf-j', branch: 'fix/qa-qf-j', spec: 'qa/fix-QF-J.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'QF-K', wt: 'qf-qf-k', branch: 'fix/qa-qf-k', spec: 'qa/fix-QF-K.md', start: 'fix', fixRound: 2, reviewNo: 2, reviewDir: QR, lastReview: QR + 'QF-K-split.md' }, // review 1 passed at 4ba110e4e; round 2 splits out .github (2026-12-20)
  { id: 'QF-L', wt: 'qf-qf-l', branch: 'fix/qa-qf-l', spec: 'qa/fix-QF-L.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'QF-M', wt: 'qf-qf-m', branch: 'fix/qa-qf-m', spec: 'qa/fix-QF-M.md', start: 'fix', fixRound: 7, reviewNo: 7, reviewDir: QR, lastReview: QR + 'QF-M-main7.md' }, // review 6 passed 33184ede5, but contract.test.ts (e) passes on build 64e5c75a4 and QF-M's schedtools gate call breaks it; also the stage text. Round 7 (2026-12-21 08:11); lands in INT-1228
  // Owner, 2026-12-20: Bot icon rail and tabs with Apple glass styling (DECISIONS "Rail and tabs").
  { id: 'LG-RAIL', wt: 'lg-rail', branch: 'feat/lg-rail', spec: 'qa/fix-LG-RAIL.md', start: 'fix', fixRound: 8, reviewNo: 8, reviewDir: NR, lastReview: NR + 'LG-RAIL-main8.md' }, // 2026-12-21 08:19: review 7 passed cc316e03b; merge round 8 over NM-S1 15da7dc2a (sweep conflicts); lands after GP-5. Before that, 03:27: reviews 3-6 hit the limit (wf_804a9939-4d0); main-session note for round 7. Earlier: review 2 passed a6fb9a5c5; the main session's look at the shots found banner and short-window bugs (2026-12-20 night)
  { id: 'LG-TABS', wt: 'lg-tabs', branch: 'feat/lg-tabs', spec: 'qa/fix-LG-TABS.md', start: 'fix', fixRound: 6, reviewNo: 6, reviewDir: NR, lastReview: NR + 'LG-TABS-int1226.md' }, // review 5 passed 09e706da2; INT-1226 found its own spec feat-lg-tabs-surfaces failing 1 of 5 (ntp-start-coding not stable); round 6 (2026-12-21 06:14). Earlier: reviews 1-4 hit the limit (wf_6a5697f8-53c)
  // 2026-12-20: the computer tool for every vision-capable model, not only Claude (design/computer-tool-providers.md).
  { id: 'BC-1', wt: 'bc-1', branch: 'feat/bc-1-vision-screen', spec: 'qa/fix-BC-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  // Owner, 2026-12-20: model agnostic (design/model-agnostic.md) and full control of Bot computers (design/bot-full-control.md).
  // Wave A: MA-1, MA-2, BC-2. The rest start as their dependencies merge (PACKAGES-R1.md "Order").
  { id: 'MA-1', wt: 'ma-1', branch: 'feat/ma-1-any-route', spec: 'qa/fix-MA-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'MA-2', wt: 'ma-2', branch: 'feat/ma-2-other-server', spec: 'qa/fix-MA-2.md', start: 'fix', fixRound: 4, reviewNo: 4, reviewDir: QR, lastReview: QR + 'MA-2-int1223.md' }, // review 3 passed 862729add; INT-1223 found guard G-17 (2026-12-21 00:32). Review 4 passed fa9bf5343 (wf_3ce72ebc-dc5, 01:40).
  { id: 'BC-2', wt: 'bc-2', branch: 'feat/bc-2-argv-refusals', spec: 'qa/fix-BC-2.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'MA-3', wt: 'ma-3', branch: 'feat/ma-3-caps', spec: 'qa/fix-MA-3.md', start: 'fix', fixRound: 5, reviewNo: 5, reviewDir: QR, lastReview: QR + 'MA-3-main5.md' }, // reviews 1-4 hit the limit in wf_9944b577-15b at a606bd537; round 5 merges build (local/index.ts and runtime.ts conflicts with MA-2) and fixes the gemma and imageResults minors (2026-12-21 04:10)
  { id: 'MA-4', wt: 'ma-4', branch: 'feat/ma-4-tool-caps', spec: 'qa/fix-MA-4.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'MA-5', wt: 'ma-5', branch: 'feat/ma-5-background', spec: 'qa/fix-MA-5.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'MA-6', wt: 'ma-6', branch: 'feat/ma-6-small-windows', spec: 'qa/fix-MA-6.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BC-3', wt: 'bc-3', branch: 'feat/bc-3-input-windows', spec: 'qa/fix-BC-3.md', start: 'fix', fixRound: 5, reviewNo: 5, reviewDir: QR, lastReview: QR + 'BC-3-main5.md' }, // reviews 1-4 hit the limit in wf_9944b577-15b at 72ac9a477; round 5 merges build and proves the image :2 answer (2026-12-21 04:10)
  { id: 'BC-4', wt: 'bc-4', branch: 'feat/bc-4-a11y', spec: 'qa/fix-BC-4.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BC-5', wt: 'bc-5', branch: 'feat/bc-5-tree-mode', spec: 'qa/fix-BC-5.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BC-6', wt: 'bc-6', branch: 'feat/bc-6-grant', spec: 'qa/fix-BC-6.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  // 2026-12-20, after the INT-1220 check: QF-H regression fix, NM-D1 build merge, the owner's ⌘B.
  { id: 'QF-K-WF', wt: 'qf-k-wf', branch: 'fix/qf-k-workflows', spec: 'qa/fix-QF-K.md', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: QR }, // 2026-12-21: QF-K #1792's reviewed .github edits, pushable now that the token has the workflow scope (resolve-1221.js). DO NOT LAUNCH.
  { id: 'QF-H', wt: 'qf-qf-h', branch: 'fix/qa-qf-h', spec: 'qa/fix-QF-H.md', start: 'fix', fixRound: 8, reviewNo: 8, reviewDir: QR, lastReview: QR + 'QF-H-int1227.md' }, // 2026-12-21 09:21: review 7 passed 752bad785; INT-1227 found two new coreimports entries (jobs.ts, uploads/extract.worker.ts). Earlier: review 6 passed d35808383. NM-D1, QF-J and QF-C1 are all on build now (64e5c75a4); merge round 7 (QF-H-merge.md, 2026-12-21 06:15) resolves the one ipc.ts conflict against all of them
  { id: 'NM-D1', wt: 'nm-d1', branch: 'feat/native-mac-nm-d1', spec: 'native-mac/NATIVE-MAC.md (section NM-D1)', start: 'fix', fixRound: 4, reviewNo: 4, reviewDir: NR, lastReview: NR + 'NM-D1-int1222.md' }, // review 3 passed e1f9851b9; INT-1222 found the windowBg test mocks (2026-12-20 21:30)
  { id: 'KB-1', wt: 'kb-1', branch: 'fix/kb-1-cmd-b-menu', spec: 'qa/fix-KB-1.md', start: 'fix', fixRound: 4, reviewNo: 4, reviewDir: QR, lastReview: QR + 'KB-1-merge.md' }, // review 3 passed a3136db29; merge round for the shortcuts.ts conflict with BH-3 (2026-12-20 22:22)
  // 2026-12-20 evening: general purpose by default (design/general-purpose.md) and integrations (design/integrations.md).
  { id: 'GP-1', wt: 'gp-1', branch: 'feat/gp-1-coding-scope', spec: 'qa/fix-GP-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'GP-2', wt: 'gp-2', branch: 'feat/gp-2-general-default', spec: 'qa/fix-GP-2.md', start: 'fix', fixRound: 5, reviewNo: 5, reviewDir: QR, lastReview: QR + 'GP-2-main5.md' }, // reviews 1-4 hit the limit (wf_6d12268d-c3b, head 619da213e); review 4 found nothing broken, round 5 runs the e2e and shots (12-21 about 01:57)
  { id: 'GP-3', wt: 'gp-3', branch: 'feat/gp-3-coding-tools-gate', spec: 'qa/fix-GP-3.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'GP-4', wt: 'gp-4', branch: 'feat/gp-4-prs-out-of-chat', spec: 'qa/fix-GP-4.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'GP-5', wt: 'gp-5', branch: 'feat/gp-5-prs-in-coding', spec: 'qa/fix-GP-5.md', start: 'fix', fixRound: 8, reviewNo: 8, reviewDir: QR, lastReview: QR + 'GP-5-main8.md' }, // 2026-12-21 08:19: review 7 passed 354a3c65f; round 8 merges NM-S1 15da7dc2a (clean), regenerates REFERENCE.md, restores the composer height check. Earlier: reviews 1-4 hit the limit in wf_60181f9e-d41 at 831baade6 (review 4: nothing broken, runs and shots not done); round 5 merges build and NM-S1 eda13ce37 (2026-12-21 03:55)
  { id: 'GP-6a', wt: 'gp-6a', branch: 'feat/gp-6a-quiet-coding', spec: 'qa/fix-GP-6a.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'GP-6b', wt: 'gp-6b', branch: 'feat/gp-6b-quiet-onboarding', spec: 'qa/fix-GP-6b.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'GP-7', wt: 'gp-7', branch: 'feat/gp-7-ios-quiet-coding', spec: 'qa/fix-GP-7.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'GP-8', wt: 'gp-8', branch: 'feat/gp-8-gp-copy', spec: 'qa/fix-GP-8.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-1', wt: 'intg-1', branch: 'feat/int-1-registry-hooks', spec: 'qa/fix-INT-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-2', wt: 'intg-2', branch: 'feat/int-2-tool-risk', spec: 'qa/fix-INT-2.md', start: 'fix', fixRound: 3, reviewNo: 3, reviewDir: QR, lastReview: QR + 'INT-2-int1224.md' }, // review 2 passed 44c47b35b; INT-1224 found the trust route missing from routeclass CLASS (2026-12-21 02:35)
  { id: 'INT-3a', wt: 'intg-3a', branch: 'feat/int-3a-catalog', spec: 'qa/fix-INT-3a.md', start: 'fix', fixRound: 3, reviewNo: 3, reviewDir: QR, lastReview: QR + 'INT-3a-int1227.md' }, // 2026-12-21 09:21: review 2 passed 89e9a77c9; INT-1227 found mcp/stdio "creation paths" fails (integrations/index.ts imports mcp/servers.js)
  { id: 'INT-3b', wt: 'intg-3b', branch: 'feat/int-3b-connect', spec: 'qa/fix-INT-3b.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-4', wt: 'intg-4', branch: 'feat/int-4-oauth-life', spec: 'qa/fix-INT-4.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-5a', wt: 'intg-5a', branch: 'feat/int-5a-ui', spec: 'qa/fix-INT-5a.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-5b', wt: 'intg-5b', branch: 'feat/int-5b-ui', spec: 'qa/fix-INT-5b.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-6', wt: 'intg-6', branch: 'feat/int-6-availability', spec: 'qa/fix-INT-6.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-7', wt: 'intg-7', branch: 'feat/int-7-coding', spec: 'qa/fix-INT-7.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'INT-8', wt: 'intg-8', branch: 'feat/int-8-ios', spec: 'qa/fix-INT-8.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  // 2026-12-20 19:10: the native-Mac chain (NATIVE-MAC.md 4.1), stacked; see PACKAGES-R1.md "The native-Mac chain".
  { id: 'NM-S1', wt: 'nm-s1', branch: 'feat/native-mac-nm-s1', spec: 'native-mac/NATIVE-MAC.md (section NM-S1)', start: 'fix', fixRound: 6, reviewNo: 6, reviewDir: NR, lastReview: NR + 'NM-S1-int1226.md' }, // review 5 passed eda13ce37; INT-1226 regression: REFERENCE.md not regenerated (uiReference.test.ts); round 6 (2026-12-21 06:14). // reviews 1-4 hit the limit (wf_23986568-5f5, head 4c6386419); main-session decisions in NM-S1-main5.md (12-21 about 01:50)
  { id: 'NM-S2', wt: 'nm-s2', branch: 'feat/native-mac-nm-s2', spec: 'native-mac/NATIVE-MAC.md (section NM-S2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-B2', wt: 'nm-b2', branch: 'feat/native-mac-nm-b2', spec: 'native-mac/NATIVE-MAC.md (section NM-B2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-E', wt: 'nm-e', branch: 'feat/native-mac-nm-e', spec: 'native-mac/NATIVE-MAC.md (section NM-E)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-F1', wt: 'nm-f1', branch: 'feat/native-mac-nm-f1', spec: 'native-mac/NATIVE-MAC.md (section NM-F1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-F3', wt: 'nm-f3', branch: 'feat/native-mac-nm-f3', spec: 'native-mac/NATIVE-MAC.md (section NM-F3)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-F2', wt: 'nm-f2', branch: 'feat/native-mac-nm-f2', spec: 'native-mac/NATIVE-MAC.md (section NM-F2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-D2', wt: 'nm-d2', branch: 'feat/native-mac-nm-d2', spec: 'native-mac/NATIVE-MAC.md (section NM-D2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-G1', wt: 'nm-g1', branch: 'feat/native-mac-nm-g1', spec: 'native-mac/NATIVE-MAC.md (section NM-G1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-G2', wt: 'nm-g2', branch: 'feat/native-mac-nm-g2', spec: 'native-mac/NATIVE-MAC.md (section NM-G2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-I2', wt: 'nm-i2', branch: 'feat/native-mac-nm-i2', spec: 'native-mac/NATIVE-MAC.md (section NM-I2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-I1', wt: 'nm-i1', branch: 'feat/native-mac-nm-i1', spec: 'native-mac/NATIVE-MAC.md (section NM-I1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-H1', wt: 'nm-h1', branch: 'feat/native-mac-nm-h1', spec: 'native-mac/NATIVE-MAC.md (section NM-H1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-H3', wt: 'nm-h3', branch: 'feat/native-mac-nm-h3', spec: 'native-mac/NATIVE-MAC.md (section NM-H3)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-H2', wt: 'nm-h2', branch: 'feat/native-mac-nm-h2', spec: 'native-mac/NATIVE-MAC.md (section NM-H2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-J1', wt: 'nm-j1', branch: 'feat/native-mac-nm-j1', spec: 'native-mac/NATIVE-MAC.md (section NM-J1)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-J2', wt: 'nm-j2', branch: 'feat/native-mac-nm-j2', spec: 'native-mac/NATIVE-MAC.md (section NM-J2)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-K', wt: 'nm-k', branch: 'feat/native-mac-nm-k', spec: 'native-mac/NATIVE-MAC.md (section NM-K)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR },
  { id: 'NM-S1b', wt: 'nm-s1b', branch: 'feat/native-mac-nm-s1b', spec: 'native-mac/NATIVE-MAC.md (section NM-S1b)', start: 'fix', fixRound: 1, reviewNo: 1, reviewDir: NR }, // 12-21: split from NM-S1 (NM-007 item 1); runs after NM-K, see NM-S1-main5.md
  // 2026-12-20 night: Tab completion (design/tab-complete.md; PACKAGES-R1.md "Tab completion"), stacked, run by dag-r1.js. TAB-9 deferred.
  { id: 'TAB-1', wt: 'tab-1', branch: 'feat/tab-1-field-hooks', spec: 'qa/fix-TAB-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-2', wt: 'tab-2', branch: 'feat/tab-2-server-hooks', spec: 'qa/fix-TAB-2.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-2b', wt: 'tab-2b', branch: 'feat/tab-2b-local-fim', spec: 'qa/fix-TAB-2b.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-3', wt: 'tab-3', branch: 'feat/tab-3-complete-server', spec: 'qa/fix-TAB-3.md', start: 'fix', fixRound: 4, reviewNo: 4, reviewDir: QR, lastReview: QR + 'TAB-3-merge.md' }, // review 3 passed 84c5560f5; merge round 4 (2026-12-21 07:05): merge build 64e5c75a4 and INT-3b 50671b35c (stacked), isSecretPath gaps, strategy.test.ts
  { id: 'TAB-4', wt: 'tab-4', branch: 'feat/tab-4-engine-editors', spec: 'qa/fix-TAB-4.md', start: 'fix', fixRound: 5, reviewNo: 5, reviewDir: QR, lastReview: QR + 'TAB-4-main5.md' }, // reviews 1-4 hit the limit (wf_11fad2de-4cd, head 63299d885); main-session note for round 5 (2026-12-21 07:05); starts after TAB-3's merge round passes
  { id: 'TAB-5', wt: 'tab-5', branch: 'feat/tab-5-composers', spec: 'qa/fix-TAB-5.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-6', wt: 'tab-6', branch: 'feat/tab-6-settings', spec: 'qa/fix-TAB-6.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-7', wt: 'tab-7', branch: 'feat/tab-7-next-prompt', spec: 'qa/fix-TAB-7.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-8', wt: 'tab-8', branch: 'feat/tab-8-term-history', spec: 'qa/fix-TAB-8.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'TAB-10', wt: 'tab-10', branch: 'feat/tab-10-docs', spec: 'qa/fix-TAB-10.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  // 2026-12-20 night: base green (PACKAGES-R1.md "Base green"); failing-name lists in audit-1219/baseline/build-68a506a21/.
  { id: 'BG-E2E', wt: 'bg-e2e', branch: 'fix/bg-e2e-load', spec: 'qa/fix-BG-E2E.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BG-DD', wt: 'bg-dd', branch: 'fix/bg-desktop-design', spec: 'qa/fix-BG-DD.md', start: 'fix', fixRound: 7, reviewNo: 7, reviewDir: QR, lastReview: QR + 'BG-DD-main7.md' }, // 2026-12-21 08:19: review 6 passed e9162a466; merge round 7 over GP-5's round-8 head (NM-S1 sweep and GP-5 design-test conflicts); stacked on GP-5. Before that, 03:27: reviews 1-4 hit the limit (wf_1aa65c94-aa5); main-session note for round 5
  { id: 'BG-DL', wt: 'bg-dl', branch: 'fix/bg-desktop-logic', spec: 'qa/fix-BG-DL.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BG-SV1', wt: 'bg-sv1', branch: 'fix/bg-server-engines-cli', spec: 'qa/fix-BG-SV1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BG-SV2', wt: 'bg-sv2', branch: 'fix/bg-server-safety', spec: 'qa/fix-BG-SV2.md', start: 'fix', fixRound: 2, reviewNo: 2, reviewDir: QR, lastReview: QR + 'BG-SV2-merge.md' }, // review 1 passed bddaba534; merge round for contract.test.ts vs build bbd7b0f67 (2026-12-21 02:35)
  { id: 'BG-SV3', wt: 'bg-sv3', branch: 'fix/bg-server-plugins', spec: 'qa/fix-BG-SV3.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR },
  { id: 'BG-TS', wt: 'bg-ts', branch: 'fix/bg-test-scoped-flags', spec: 'qa/fix-BG-TS.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR }, // 2026-12-21 00:19 (review 1 passed d38100938 at 00:48): test:scoped runs desktop tests without the package's own flags (NM-D1-4.md minor 1)
  { id: 'CORE-1', wt: 'core-1', branch: 'fix/core-1-plugin-hooks', spec: 'qa/fix-CORE-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR }, // 2026-12-21 about 06:18: the coreimports ratchet goes green again (INT-1226: inbox.ts botcomputer from QF-A, router.ts local from TAB-2); promised in the PR bodies of #1767 and #1814
  { id: 'UI-1', wt: 'ui-1', branch: 'fix/ui-1-build-ui-bugs', spec: 'qa/fix-UI-1.md', start: 'spec', fixRound: 1, reviewNo: 1, reviewDir: QR }, // 2026-12-21 about 07:06: build UI bugs BG-DD found (invisible fallback link on light, stash toast, cut sidebar row). DO NOT LAUNCH until NM-S1, GP-5, LG-RAIL and BG-DD have landed
]

const SPEC_SCHEMA = {
  type: 'object',
  properties: {
    worktree: { type: 'string' },
    branch: { type: 'string' },
    confirmed: { type: 'array', items: { type: 'string' } },
    alreadyFixed: { type: 'array', items: { type: 'string' } },
    refuted: { type: 'array', items: { type: 'string' } },
    specPath: { type: 'string' },
  },
  required: ['confirmed', 'specPath'],
}

const FIX_SCHEMA = {
  type: 'object',
  properties: {
    head: { type: 'string' },
    filesChanged: { type: 'number' },
    testsAdded: { type: 'array', items: { type: 'string' } },
    testRuns: {
      type: 'array',
      items: {
        type: 'object',
        properties: { command: { type: 'string' }, passed: { type: 'number' }, failed: { type: 'number' } },
        required: ['command'],
      },
    },
    fixed: { type: 'array', items: { type: 'string' } },
    left: {
      type: 'array',
      items: { type: 'object', properties: { item: { type: 'string' }, reason: { type: 'string' } }, required: ['item', 'reason'] },
    },
    ownerCalls: { type: 'array', items: { type: 'string' } },
  },
  required: ['head', 'fixed'],
}

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['pass', 'changes'] },
    head: { type: 'string' },
    blocking: {
      type: 'array',
      items: {
        type: 'object',
        properties: { item: { type: 'string' }, repro: { type: 'string' }, direction: { type: 'string' } },
        required: ['item'],
      },
    },
    minor: { type: 'array', items: { type: 'string' } },
    probes: { type: 'number' },
    tests: { type: 'string' },
  },
  required: ['verdict', 'head', 'blocking'],
}

function pre(p) {
  return 'You are a workflow agent: do this task yourself with your own tools, and do not start other agents or sessions. ' +
    'First read ' + B + '/RULES.md and ' + B + '/pkg-common.md and follow them exactly; they override anything else you are told. ' +
    'Your package is ' + p.id + '. Its notes are the "' + p.id + '" section of ' + NOTES + ' (new packages are under "New packages"). ' +
    'Worktree: ' + P + '/wt.noindex/' + p.wt + '. Branch: ' + p.branch + '. Spec: ' + P + '/audit-1219/' + p.spec + '. ' +
    'Handoff note: ' + P + '/audit-1219/handoff/' + p.id + '.md. Read it before you explore the code; spec and fix agents write it before returning, reviewers only read it (see "Handoff notes" in pkg-common.md). '
}

function specPrompt(p) {
  return pre(p) + 'Then read ' + B + '/pkg-spec.md and do it for this package. Return the structured result.'
}

function fixPrompt(p, round, reviewPath, blocking) {
  let review = 'There is no new review for this round: follow the package notes and the spec.'
  if (reviewPath) {
    review = 'The latest review is ' + reviewPath + '. Read it in full.'
    if (blocking && blocking.length) review += ' Its blocking items, as JSON: ' + JSON.stringify(blocking)
  }
  return pre(p) + 'Then read ' + B + '/pkg-fix.md and do it for fix round ' + round + ' (wherever the brief says {ROUND}, use ' + round + '). ' +
    review + ' Return the structured result.'
}

function reviewPrompt(p, n, path) {
  return pre(p) + 'Then read ' + B + '/pkg-review.md and do it as review ' + n + ' (wherever the brief says {N}, use ' + n + '). ' +
    'Write the review to ' + path + '. Earlier reviews of this package are in ' + p.reviewDir + ' (files named ' + p.id + '-<n>.md). Return the structured result.'
}

async function review(p, n) {
  const path = p.reviewDir + p.id + '-' + n + '.md'
  let r = await agent(reviewPrompt(p, n, path), { label: p.id + ':review ' + n, phase: 'Review', schema: REVIEW_SCHEMA, model: 'sonnet' })
  if (!r) {
    log(p.id + ': review ' + n + ' agent died; retrying once')
    r = await agent(reviewPrompt(p, n, path), { label: p.id + ':review ' + n + ' retry', phase: 'Review', schema: REVIEW_SCHEMA, model: 'sonnet' })
  }
  return { r: r, path: path }
}

function fixSummary(f) {
  if (!f) return null
  return { head: f.head, fixed: (f.fixed || []).length, left: f.left || [], ownerCalls: f.ownerCalls || [], testRuns: f.testRuns || [] }
}

async function runPkg(p) {
  const out = { id: p.id, status: 'unknown', fixes: [], reviews: [] }
  if (p.start === 'spec') {
    const s = await agent(specPrompt(p), { label: p.id + ':spec', phase: 'Spec', schema: SPEC_SCHEMA, model: 'sonnet' })
    if (!s) { out.status = 'spec-failed'; log(p.id + ': spec agent failed'); return out }
    out.spec = { path: s.specPath, confirmed: s.confirmed, alreadyFixed: s.alreadyFixed || [], refuted: s.refuted || [] }
    log(p.id + ': spec written, ' + s.confirmed.length + ' confirmed findings')
    if (!s.confirmed.length) { out.status = 'nothing-confirmed'; return out }
  }
  let round = p.fixRound
  let n = p.reviewNo
  if (p.start !== 'review') {
    const f = await agent(fixPrompt(p, round, p.lastReview || null, null), { label: p.id + ':fix ' + round, phase: 'Fix', schema: FIX_SCHEMA, model: 'sonnet' })
    out.fixes.push(fixSummary(f))
    if (!f) { out.status = 'fix-failed'; log(p.id + ': fix round ' + round + ' failed'); return out }
    log(p.id + ': fix round ' + round + ' pushed ' + f.head)
    round++
  }
  for (let i = 0; i < MAX_REVIEWS; i++) {
    const res = await review(p, n)
    const r = res.r
    out.reviews.push({ n: n, path: res.path, verdict: r ? r.verdict : 'died', head: r ? r.head : null, blocking: r ? r.blocking.length : null })
    if (!r) { out.status = 'review-failed'; log(p.id + ': review ' + n + ' failed twice'); return out }
    log(p.id + ': review ' + n + ' ' + r.verdict + (r.verdict === 'pass' ? '' : ' (' + r.blocking.length + ' blocking)'))
    if (r.verdict === 'pass') { out.status = 'pass'; out.head = r.head; return out }
    if (i === MAX_REVIEWS - 1) break
    const f = await agent(fixPrompt(p, round, res.path, r.blocking), { label: p.id + ':fix ' + round, phase: 'Fix', schema: FIX_SCHEMA, model: 'sonnet' })
    out.fixes.push(fixSummary(f))
    if (!f) { out.status = 'fix-failed'; log(p.id + ': fix round ' + round + ' failed'); return out }
    log(p.id + ': fix round ' + round + ' pushed ' + f.head)
    round++
    n++
  }
  out.status = 'changes-after-' + MAX_REVIEWS + '-reviews'
  log(p.id + ': still has blocking items after ' + MAX_REVIEWS + ' reviews; stopping this package for the main session to judge')
  return out
}

const only = Array.isArray(args) && args.length ? PKGS.filter(p => args.indexOf(p.id) !== -1) : PKGS
if (only.length !== PKGS.length) log('Running ' + only.length + ' of ' + PKGS.length + ' packages: ' + only.map(p => p.id).join(', '))
const results = await parallel(only.map(p => () => runPkg(p)))
return results.filter(Boolean)
