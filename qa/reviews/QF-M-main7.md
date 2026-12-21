# QF-M main-session note 7 (fix/qa-qf-m, 33184ede5)
Verdict: changes.

Written by the main session on 2026-12-21 at 08:11, after review 6 passed 33184ede5 (qa/reviews/QF-M-6.md). Review 6's closed items stand: sec-7-07, sec-7-08, sec-7-09, the 760x480 layout, typecheck and test:scoped. This round fixes the two items below and nothing else.

Your branch is current with origin/build 64e5c75a4 and merges cleanly with it. It also merges cleanly with the seven packages now in the INT-1227 test (QF-A2, INT-3a, INT-3b, QF-H, NM-S1, LG-TABS, CORE-1). QF-M lands in the next batch, INT-1228, so this round costs no landing time. Do not merge anything other than origin/build.

## Blocking

1. **contract.test.ts (e) passes on build, and QF-M breaks it.**
   - **Evidence for build:** BASE-1227 ran the full server suite on 64e5c75a4. In /private/tmp/claude-501/i27-b-server.log, line 28328 reads: `ok 4419 - (e) every file in a plugin closure only touches approvals, gate, bridge and vault its owning plugin is allowed to; raw-ctx call sites are a named, shrink-only list`. Lines 28334 and 28340 show the other two (e) tests pass as well.
   - **Why the earlier claim was wrong:** round 3 and reviews 3 to 6 said "(e) is red on build too". That comparison used build 05f2bb194. BG-SV3 (PR #1814) landed later and turned (e) green, by naming the safe raw-ctx call sites in `RAW_CTX_SITES` (contract.test.ts, about lines 203 to 214 on build). That list may only shrink.
   - **Cause on your head:** QF-M's new `const g = await ctx.gate.ask({` in plugins/claude-code/schedtools.ts (about line 39, the sec-7-08 `confirm`) is in the import closure of 13 other plugins. Those plugins do not hold the gate capability, so (e) flags the line once in each closure.
   - **What to do:**
     1. First run `packages/server/src/plugins/contract.test.ts` on your head, and save the log, to confirm this.
     2. Change the code so that no plugin without the gate capability can reach the gate call with its own scoped ctx. Choose the smallest change that does this. Ways to do it include:
        - the schedule_task tool handler, which runs with claude-code's ctx, asks the owner and passes the result in;
        - inject the asker as a parameter;
        - cut the import edge that pulls schedtools.ts into the other closures.
     3. Read how build handles delegate.ts's gate call: it holds the same kind of call, and (e) does not flag it.
     4. Never add an entry to `RAW_CTX_SITES` or `GATE_PLUGINS`. Both lists may only shrink, and growing one needs the owner's review (pkg-common.md, "Shrink-only lists never grow").
   - **Keep sec-7-08 exactly as it is:**
     - create and update ask the owner with strict and force;
     - a denial throws;
     - delegate passes the signal;
     - list, delete and run-now are unchanged.
   - **Proof:**
     - contract.test.ts passes on your head;
     - the sec-7-08 tests pass;
     - the sec-7-08 failure proof still fails with the fix's source files checked out at origin/build (pkg-common.md "Tests");
     - plugins share these closures, so run every test file under packages/server/src/plugins (`src/plugins/*.test.ts`, `src/plugins/*/*.test.ts`) once, with --test-timeout=120000;
     - compare every failure with BASE-1227's list (/private/tmp/claude-501/i27-b-server.names), and show any failure that is not on that list failing on build too, under the new pkg-common rule.
2. **The setup-action stage text says commands will run that will not.**
   - In missions/runner.ts (about line 1776), `queueSetupActions` builds its stage text from every `runOnWorktreeCreate` name, pinned or not. `runAutomatic` (sec-7-07) skips every command whose sha256 is not pinned, so the owner reads that a command runs when it does not.
   - **Fix:** build the text from the commands that will run. Name the skipped ones as waiting for the owner's approval in Settings, or give their count.
   - **Test:** a mission whose project has one pinned and one unpinned command shows the pinned one as running and the unpinned one as waiting. It must fail without the fix.

## Not blocking

- Pins stay when the switch is turned off. That does no harm, because switching it on again re-pins.
- **Update prs/QF-M.md:**
  - remove the claim that contract (e) is red on build;
  - say how the gate call now avoids the other closures;
  - describe the stage text fix;
  - keep the note that repositories that already had project scripts on need one approval.
- Leave the "Repositories row" text gap seen in your shots alone. It is not QF-M's, and the main session added it to UI-1.

## Runs this round

- tsc --noEmit for protocol and server, and for desktop too if any desktop file changes.
- contract.test.ts, the plugins folder run above, projectscripts, schedtools and missions tests, and `pnpm test:scoped --no-e2e`.
- If no desktop file changes, the e2e spec and shots from round 6 still stand. If one does, run e2e/pr/fix-qa-qf-m.spec.ts with small-dark and large-dark and take new shots.

## Isolation

- Use only ports 48901 to 48909. Other jobs use 48711 to 48899, and the owner's app uses 4000.
- Use your own BOATHOUSE_DATA_ROOT and TMPDIR under P/wt.noindex/qa-tmp.
- Never touch P/wt.noindex/int-1227 or P/wt.noindex/int-1227-base: INT-1227 is using them.
- Heavy jobs go through heavy.sh.
