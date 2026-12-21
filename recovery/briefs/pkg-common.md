# Common rules for package work (resumed 2026-12-20)

Read RULES.md first. This file adds to it. Wherever the two differ, RULES.md wins.

## Places

- **P** = /Users/natejly/Desktop/personal-agent. The repository is P/app (natejly/tabs). PRs merge into the "build" branch.
- **Your worktree.** Work only in the worktree your prompt names, under P/wt.noindex/. Never edit P/app, which is the owner's checkout, or another package's worktree.
- **Your package's notes** are in P/audit-1219/recovery/PACKAGES-R1.md, under the package id. Read them before anything else.
- **Other references:**
  - Product decisions are in P/audit-1219/DECISIONS.md. Follow them.
  - The test harness is described in P/audit-1219/qa/HARNESS.md.
  - The native-Mac plan and its screenshot tool are in P/audit-1219/native-mac/ (NATIVE-MAC.md and tools/README.md).

## Handoff notes (owner, 2026-12-20 about 22:20: "let's make sure we're handing context off so we'r not wasting")

Each package has one handoff note, **P/audit-1219/handoff/<ID>.md**. Write it only with the Write or Edit tool. It carries what one round learned to the next round, so no agent re-explores what is already known.

- **Read it first.** Read it right after this file, the package notes, the spec and the latest review.
  - If it is missing, start it.
  - Its first line names the commit it applies to. Re-check a recorded fact only when the code it describes changed since that commit (`git diff <that commit>..HEAD -- <files>`), or when checking it is your task.
- **Spec agents** start the note:
  - the files and functions involved, with line numbers;
  - what each confirmed finding needs;
  - the exact commands that run the package's tests, with the isolation variables.
- **Fix agents** update it at the end of every round, before returning. They replace stale parts rather than appending. Cover:
  - line 1: `# <ID> handoff (round N, <branch>, <head commit>)`;
  - the files changed and why, and the decisions made with their reasons;
  - every command run, with its log path and result, including the failure proofs (the parent sha and the failing test);
  - what is left or not verified, and why;
  - pitfalls: slow or hung tests, flaky files, heavy.sh waits, merge traps.

  Keep it under about 80 lines.
- **Reviewers** may use the note for file lists and commands. Its claims are the fixer's account, not evidence: verify each one yourself. Do not edit the note. Your review file is your record.
- **Finding your way:** search first (git grep, file lists), then read only the line ranges you need, not whole files. Send long output to a log under $TMPDIR and read the summary.

## Repository rules (from app/CLAUDE.md and its docs)

- Build features as plugins first; put no feature code in core files.
- Read docs/ui/REFERENCE.md before any UI change.
- **REFERENCE.md is generated** (main session, 2026-12-21, after INT-1226 caught NM-S1).
  - If your diff changes packages/desktop/src/renderer/src/styles.css or ui.tsx, or any other file scripts/ui-reference.ts reads, run `pnpm ui:ref` and commit the regenerated docs/ui/REFERENCE.md.
  - Do the same after merging build into a branch that changed those files.
  - uiReference.test.ts ("docs/ui/REFERENCE.md is current") fails otherwise.
- **The coreimports ratchet.** Never add a new entry to plugins/coreimports.test.ts's list. Core files must not compare to or import a specific plugin; add a generic hook instead, in its own commit. The test is red on build until CORE-1 lands, so it cannot catch a new entry yet: check your own diff.
- Keyboard shortcuts go in appChords.ts.
- Use selects for known option sets.
- In UI text, say "Dev mode".

## Node

Start every shell command that runs node, pnpm, npx, tsx, vitest or playwright with:

    export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH" &&

/usr/local/bin holds an older Node and a broken pnpm shim. After merging build, if node_modules is missing or stale, run pnpm install --frozen-lockfile through heavy.sh.

## Heavy commands

Run every typecheck, build, test run and Electron launch through the machine-wide load limiter:

    HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh <command>

- For Electron and Playwright, use HEAVY_SLOTS=2.
- Prefer targeted test files while you iterate.
- Before you finish, run the typecheck for each touched package (pnpm -C <pkg> exec tsc --noEmit -p <tsconfig>, or the package's own typecheck script) and `pnpm test:scoped --no-e2e` from the worktree root (the repo's per-PR rule in its CLAUDE.md: the unit tests related to your changed files). Run a package's full suite only when you changed a core or shared plumbing file (loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts, slots.ts, wire.ts, router.ts, protocol types). Since 2026-12-20 full suites run on each merge batch in the main session's integration check, which keeps the heavy.sh queue short.
- Redirect long output to a log file under $TMPDIR and read the summary. Do not flood your context.
- The daemon and desktop test scripts set no per-test timeout, so one stuck test can hold a heavy slot for hours (2026-12-20: transport.test.ts hung 63 minutes, connReliability.test.ts 27). Run those suites with the tsx --test command from the package's own test script plus --test-timeout=120000. A test file still running after 20 minutes is hung: report it as a failure by name, re-run that file alone once, and do not wait it out.

## Test servers, Electron and screenshots

Follow HARNESS.md:
- Servers use ports 48000-48989. The native-Mac capture tool uses 46100-46149 or 49000-49099. Never use port 4000.
- Set BOATHOUSE_DATA_ROOT to a fresh mktemp folder under $TMPDIR. Never use ~/.boathouse or ~/.grokbot-clone.
- Give Electron a temp --user-data-dir, and set BOATHOUSE_FAKE_PROVIDER=1 and BOATHOUSE_NO_FOCUS=1.
- Kill only PIDs you started.
- Take screenshots only through Playwright or the capture tool, and only of your own test window.
- Never launch /Applications/Tabs.app.

## Git

- **Commit messages.** Write the message to a file under $TMPDIR with the Write tool, then run git commit -F <file>. The last line of every message must be:

      Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

- **Updating with build.** Run git fetch origin, then git merge origin/build, which makes a merge commit. Never rebase a branch that is already pushed. When resolving a conflict, read both sides and keep every change from build as well as every change from the package.
- **Pushing.** Push only your package branch: git push -u origin <branch>. Never push build or main, and never force.
- **PRs.** Do not create, edit or merge PRs. The main session does that.
- **PR body.** Keep it at P/audit-1219/prs/<ID>.md, written with the Write tool. Cover:
  - what changed and why;
  - the finding ids;
  - tests and how they were proved;
  - behaviour changes the owner will notice;
  - for UI work, before and after screenshot paths.

  End it with the line "🤖 Generated with [Claude Code](https://claude.com/claude-code)".
- **Finishing.** Leave the worktree clean: everything committed, no stray files. Never delete a worktree or a branch.

## Tests

- Every fix needs a test that fails without the fix.
- **Proving that it fails:**
  1. Commit first.
  2. Run git checkout <parent-sha> -- <fixed source files> and run the test. It must fail.
  3. Run git checkout HEAD -- <the same files>, and confirm with git status that the tree is back as it was.

  Never prove a failure on uncommitted work: checking out over it would destroy the fix.
- Never skip a test, weaken an assertion, or mark a blocking item "later".
- **"It fails on build too" must be shown on today's build** (main session, 2026-12-21, after QF-M's round 6).
  - Before you call a failure pre-existing, show it failing on the current origin/build commit, and name that commit.
  - An older build does not count, because build changes every few hours. Earlier landings have turned red tests green, for example contract.test.ts (e) with BG-SV3.
  - Evidence that counts:
    - the main session's newest base logs (the BASE-<n> report in P/audit-1219/recovery names them, for example /private/tmp/claude-501/i27-b-<suite>.log for 64e5c75a4);
    - or a run in a scratch detached worktree of origin/build that you make yourself (`git worktree add --detach P/wt.noindex/<id>-base origin/build`). Never use another job's worktree.
  - Reviewers check that evidence. A claim without it is a blocking item.
- **Shrink-only lists never grow.** Never add an entry to a test's allowlist or named-exceptions list: the coreimports allowlist, contract.test.ts's RAW_CTX_SITES and GATE_PLUGINS, or any list whose comment says it may only shrink. Growing one needs the owner's review. Change the code so it needs no entry.
- Test data that is dangerous command text is data. It lives in test files written with the Write tool and is passed straight to the classifier functions under test. Never pass it to a shell, exec, spawn or eval, and never type it into a Bash command line.

## Owner calls

- Decide product questions yourself where DECISIONS.md, the spec or the product's direction answers them, and record each decision in the spec.
- List only true owner calls, such as money, signing, accounts or deleting owner data, and keep building around them.
