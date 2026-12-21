# QF-C1 INT-1223 note (fix/qa-qf-c1, 1b135b238)
Verdict: changes.

INT-1223 merged QF-C1 with eight other packages (recovery/INT-1223.md, wf_17b1b716-6ee, checked by an independent verifier). QF-C1's own work passes except for two native-Mac guards, so QF-C1 stays out of build until this round passes. PR #1770 is open on this branch and updates itself.

## Blocking
1. **G-05, px values.**
   - components/addressbar.css has 8 px values against the limit of 7.
   - Commit 14c810b78 adds `font-size: 12px`.
   - **Fix:** use the matching `--t-*` type token (docs/ui/REFERENCE.md), with no new px value.
2. **G-16, `title=` tooltips.**
   - components/WebToolbar.tsx has 3 `title=` against the limit of 2.
   - Commits 14c810b78 and 442346321 add a `title=` span.
   - **Fix:** use the Tip component, as the other toolbar controls do, with the same text.

A guard's allowlist may only shrink. Never raise a limit. Both guards fail 3 of 3 runs on the merged tree and pass on base.

## Also
- **First merge origin/build as it is when you start, with a merge commit.** Never rebase.
  - INT-1, TAB-1, GP-1, GP-3 and BG-SV1 landed at 2b054bbe1.
  - The main session starts this round after the INT-1224 batch lands, so build will also hold NM-D1.
  - NM-D1 and QF-C1 both change main/ipc.ts and main/pageDialogs.ts. Resolve by keeping both sides' behaviour, and keep both sides' tests.
- Run through heavy.sh:
  - native-mac-guards.test.ts, the whole file;
  - the QF-C1 tests;
  - the desktop typecheck;
  - `pnpm test:scoped --no-e2e`.
- Prove that G-05 and G-16 fail on 1b135b238 and pass after the fix.
- If the address bar text size changes visibly, take before and after shots of the address bar in glass-light and solid-dark with the capture tool, and name the change in the PR body (prs/QF-C1.md and recovery/pr-bodies/QF-C1.md).
- Write files only with the Write and Edit tools.
- Start or update the handoff note P/audit-1219/handoff/QF-C1.md.

## For review 9
- G-05 and G-16 pass with their limits unchanged, and no other guard count rises.
- The tooltip text and the font size read as before, or the PR body names the change, with shots.
- The merge with origin/build is clean.
