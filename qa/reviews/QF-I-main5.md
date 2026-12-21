# QF-I main-session note for fix round 5 (fix/qa-qf-i, 67e4b05d6)
Verdict: changes.

Written by the main session at 2026-12-21, about 00:40.
- Review 4 passed at 67e4b05d6.
- Before merge, the main session sends it back for two correctness items that reviews 1 to 4 carried as minor, and for the PR body.
- The rest of the package is accepted, and this round must not reopen it.

## Blocking

1. **A daily pause must never drop another pause.**
   - **The bug.**
     - packages/server/src/usage.ts:231 `pause()` writes `${today}|daily` to the same `budgetPaused` key that a plain pause uses. A plain pause for today, from a cap that is not daily (QF-I-1.md names the Bot computer case), is replaced.
     - When the daily cap is then raised or Stop at limit is turned off, `isPaused()` (usage.ts:235) deletes the key. The other pause is gone for the rest of the day, so the Bot can spend past that cap.
   - **The fix.**
     - A daily pause never replaces a plain pause for today.
     - Lifting the daily cap clears only what the daily cap caused.
     - Any order must work: plain then daily, or daily then plain, for one Bot or for the global key ''.
   - **Tests** in packages/server/src/usage.test.ts. Each must fail on 67e4b05d6:
     - plain pause, then daily pause, then the daily cap is lifted: isPaused stays true for today;
     - daily pause, then plain pause, then the daily cap is lifted: isPaused stays true;
     - the next day, both are clear;
     - a daily pause alone is still lifted at once by a raised cap, as the package intends.
2. **Import must not drop a clean line that has an untrusted twin.**
   - **The bug** (QF-I-1.md, minor 1): the memory import skips a clean line when an untrusted line with the same text exists. The probe gave `{"imported":0,"skipped":1}`, while `decideMemory` stores it (ADD). That breaks the spec's rule 02 and loses the clean copy.
   - **The fix:** the dedupe key includes whether the line is clean.
   - **Tests** in packages/server/src/plugins/memory/qfi.test.ts. They cover both orders, clean then untrusted and untrusted then clean, and they fail on 67e4b05d6.
3. **The PR body, prs/QF-I.md, must name:**
   - the payer label renames: "Local" is now "Local models", and "OpenAI API key" is now "OpenAI key";
   - that `perProvider.openai` caps now also count Codex API-key spend;
   - how an `openai:codex` turn (Codex on its own default model, unpriced in the ledger) counts against caps: the fallback price, with the number and the file:line it comes from. Do not change that behaviour in this round;
   - that the month window around a DST change is the old behaviour and is unchanged.

## Also

- **Keep the round small:** usage.ts, the memory import file, their two test files, the PR body and the handoff note. If origin/build moved, merge it first. Never rebase.
- **Heavy jobs** (typecheck, test:scoped, suites) go through heavy.sh. Write files only with the Write and Edit tools.
- **Known noise. Do not chase:**
  - slots.test.ts 385, 386 and 393 fail on build too;
  - claude.stream-failure.test.ts B12 tests 50 and 51 flake under load;
  - desktop codeTimeline.test.ts "an orchestrating session...": this package does not touch it, and INT-1224's base run settles it.
- **Update handoff/QF-I.md:** round 5, the commit, the tests and their logs, and the failure proofs.

## For review 5

- **Judge both items by class:**
  - every order of a daily pause and a plain pause on one key, and on the global key;
  - every order of clean and untrusted twins in one import, and across two imports.
- **Check the PR body lines** in item 3.
- **Check scope:** nothing outside the files listed above.
