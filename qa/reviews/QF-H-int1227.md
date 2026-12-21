# QF-H main-session note (fix/qa-qf-h, 752bad785): regression found by INT-1227
Verdict: changes.

Written by the main session on 2026-12-21 at 09:21. The owner asked the main session to focus on landing finished work. This round fixes one regression and nothing else. PR #1775 is open.

INT-1227 merged QF-H on build 64e5c75a4 (handoff/INT-1227.md; prefix trees in P/wt.noindex/qa-tmp/attr1227.result). QF-H adds two entries to packages/server/src/plugins/coreimports.test.ts, which checks that core never imports a plugin:
- packages/server/src/jobs.ts: `import { readEnv, repoExecPairs, repoExecPairsSync } from './plugins/claude-code/git.js'`
- packages/server/src/uploads/extract.worker.ts: `const { runInspect } = await import('../plugins/files/inspectjob.js')`

## Why this blocks landing
- Build's three entries (inbox.ts twice, and router.ts) come from earlier packages, and CORE-1 removes all three in the same batch. So once CORE-1 lands, the test is green on build, and QF-H would turn it red again.
- On the prefix tree without QF-H, only build's three entries appear. On the tree with QF-H, these two appear as well.
- Review 7 said "No new coreimports entry in the diff". That was wrong: the test was already red on build, and that hid them.

## Blocking

1. **Remove both imports without adding an allowlist entry.**
   - Core must not import a plugin (repo CLAUDE.md). A generic hook goes in its own commit, first.
   - Possible fixes include:
     - move the generic git environment helpers into a core module that the claude-code plugin also uses;
     - give the extract worker its inspector through a generic hook or a core module.
   - Never add a coreimports allowlist entry (pkg-common.md, "Shrink-only lists never grow").
2. **Keep QF-H's behaviour exactly as it is:** the git hardening and the file and path confinement, including round 7's fileOps change. All of QF-H's tests must still pass, and so must their failure proofs.
3. **Proof:** coreimports.test.ts on your head reports exactly build's three entries and nothing else. Do not merge CORE-1 or anything else.
4. **Runs:**
   - QF-H's own tests, and the tests for jobs and uploads;
   - server and desktop typecheck, and `pnpm test:scoped --no-e2e`;
   - every test file under packages/server/src/plugins, once, with --test-timeout=120000. Compare every failure with BASE-1227's list (/private/tmp/claude-501/i27-b-server.names). A failure counts as pre-existing only if it is shown on today's build (pkg-common.md, "Tests").
5. **Update prs/QF-H.md** to describe the fix. The main session will update PR #1775's body.

## Isolation
- Use only ports 48951 to 48959. Other jobs use 48711 to 48949, and the owner's app uses 4000.
- Use your own BOATHOUSE_DATA_ROOT and TMPDIR under P/wt.noindex/qa-tmp.
- Never touch P/wt.noindex/int-1227 or its prefix trees (int-1227-2, int-1227-4, int-1227-base): INT-1227 is still using them.
- Heavy jobs go through heavy.sh.
