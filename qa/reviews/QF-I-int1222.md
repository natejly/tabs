# QF-I review int1222 (fix/qa-qf-i, ee6274d5c)
Verdict: changes.

Written by the main session from the pre-merge integration test INT-1222 (P/audit-1219/recovery/INT-1222.md, checked by an independent verifier). Review 2 passed this head on its own. With build, it breaks two tests, so it was held while the other 8 packages of the batch merged. origin/build is now bf76608f6.

## Blocking

1. **i18n.test.ts fails on the merged tree, 3 of 3 runs, and passes on base.**
   - The failing test is "every key a shipped locale has keeps the English placeholders", and it fails with: es: not in en.json: "Some models have no known price…".
   - The cause: commit a4b5bd536 changed that English string in Usage.tsx and updated only shared/locales/es.json. en.json, or whatever this repo's English key list is, has no key for the new string. The other 9 shipped locales (de, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans) still carry the old one.
   - **Fix:**
     - Read how the I18N package lays out catalogs (P/audit-1219/i18n/LAYOUT.md, and the i18n test).
     - Give the new English string its key wherever English keys live.
     - Translate it properly into all 10 shipped locales, matching each catalog's tone and keeping placeholders.
     - Remove the stale old-string entries if the test or layout calls for it.
     - Do not loosen the test.
2. **native-mac-guards.test.ts G-23 fails once NM-A2 is in the tree.** NM-A2 is now in build.
   - The failure: G-23 "raw toLocaleTimeString, toLocaleDateString, DateTimeFormat outside the helpers" reports `lib/usageView.ts: 1 (limit 0)`. QF-I added an `Intl.DateTimeFormat` line at usageView.ts:17, and NM-A2 set the G-23 baseline to `{}`.
   - **Fix:** format through the sanctioned helpers instead: lib/timeFormat.ts, lib/format.ts or lib/msgTime.ts (the G-23 hint names NM-059 and lib/timeFormat.ts). That way the time follows the owner's 12/24-hour and system settings.
   - Add a helper there only if none fits. Do not add a guard exemption or raise the baseline.

## Required in this round

- **Merge origin/build into the branch first, with a merge commit.** Never rebase. build now has NM-A2, plus BC-1 (server/src/loop.ts) and BC-2 (server/src/slots.ts), which touch files QF-I also changed. The main session's read-only merge-tree check found this merge clean. Keep both sides.
- **Proof, all through heavy.sh with --test-timeout=120000 and the usual isolation** (own PORT, TMPDIR, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp; never port 4000 or ~/.boathouse):
  - Run i18n.test.ts and native-mac-guards.test.ts alone; both must pass every rule that passes on build.
  - Run QF-I's own tests.
  - Run the desktop and server typechecks, and the full desktop and server suites.
  - Compare the failing test names with the INT-1222 base lists (P/audit-1219/baseline/build-68a506a21/i21-m-desktop.names and i21-m-server.names). Explain any name that is not on them.
- Make no other changes in this round.
