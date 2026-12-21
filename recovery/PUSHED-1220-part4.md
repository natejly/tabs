# Push part 4 (2026-12-20, 22:05 to 22:25 PST)

The owner asked at 22:19: "make sure we've pushed all progress that is good so far". The main session did the push itself. These scripts are all read-only, apart from the push:
- conflicts2.mjs, unpushed.mjs, secretscan.mjs, fixturecheck.mjs and leftover.mjs;
- all are in /private/tmp/claude-501/s/466517303421/.

## Before the push

- Every branch that has passed review was already on origin at its passing head: QF-C1, QF-E2, QF-M, MA-2, KB-1, GP-1, GP-3, INT-1, TAB-1, TAB-2 and BG-SV1.
- 45 commits on 14 package branches were on no remote ref. These were the in-progress packages' latest fix rounds.

## Secret scan

- **Scope:** every new object the 14 branches reach and no remote ref reaches: 389 objects, of which 101 are blobs.
- **Rules:** the push-all-2 rules (path rules, plus the content rules for Anthropic, OpenAI, GitHub, Slack, AWS and Google keys and private keys).
- **Hits:** two rule hits, anthropic-key and github-token, both in packages/server/src/plugins/botcomputer/botcomputer.test.ts.
- **Result:** fixturecheck.mjs checked all 8 tokens in that file on fix/qa-qf-a (the only branch whose unpushed commits touch the file), feat/ma-3-caps, fix/qa-qf-i, feat/int-2-tool-risk and origin/build.
  - All 8 are byte-identical to tokens already on origin in the same path, so they are test fixtures that are already public.
  - No possibly-real token was found. No token was printed.

## Pushed: fast-forward, same branch name, no force

- Moved:
  - feat/gp-5-prs-in-coding e08cf2adf..10c3506ac;
  - feat/lg-rail ed40ac504..915c82f61;
  - feat/ma-3-caps 1aca94756..ee7ecf633;
  - feat/native-mac-nm-d1 e1f9851b9..cb9e0a44a;
  - feat/native-mac-nm-s1 a585ab6cd..5836fc0c9;
  - fix/bg-desktop-design 1915df086..faf8d1f09;
  - fix/qa-qf-a b99449403..345332096;
  - fix/qa-qf-i ee6274d5c..2709c82d1.
- New on origin: feat/gp-2-general-default, feat/int-2-tool-risk, feat/tab-2b-local-fim, feat/tab-3-complete-server, fix/bg-desktop-logic and fix/bg-e2e-load.
- No push touched build, main or master. Nothing was force-pushed. No index, branch or working tree changed.

## After the push (leftover.mjs, about 22:20)

- No branch, tag or refs/boathouse ref holds unpushed commits, apart from commits that agents made minutes earlier and push at the end of their round:
  - KB-1: a5701f1bb, its round-4 merge of origin/build;
  - BG-DL: 1d407a806, its round 1.
- The other commits on no remote ref are throwaway test merges in the detached integration worktrees: P/wt.noindex/int-1220, int-1221, int-1222 and int-1223. Every package head they merge is on origin. They need no push.

## Uncommitted work (reported, not touched)

- 12 worktrees have uncommitted changes. All but two belong to packages whose agents are mid-round, last changed 5 to 35 minutes before:
  - bg-dl, bg-sv2, bg-sv3, gp-2, lg-rail, nm-d1, qf-qf-a, qf-qf-f1 and tab-3;
  - lg-tabs, which is in the middle of merging origin/build (179 files, conflicts resolved, merge not yet committed).
- The other two:
  - scratchpad/base is the main session's scratch tree;
  - P/app is the owner's checkout, with the owner's own 3 untracked files. Not touched.
- Snapshots of active worktrees are forbidden. Each agent commits and pushes at the end of its round.

## Not on GitHub

audit-1219 (this folder) is only on this Mac.
- It is 398 MB in all, mostly screenshots (native-mac 279 MB, design 75 MB).
- The text files are about 28 MB in 1110 files: specs, reviews, decisions, briefs, tools and plans.
- Backing it up needs the owner's yes, and the backup must exclude design/owner-rail-ref-1220.webp. The main session asked at about 22:25.
