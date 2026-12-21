# GP-2 main-session note after review 4 (feat/gp-2-general-default, 619da213e)
Verdict: changes.

Written by the main session on 2026-12-21 at about 01:57. GP-2 used its four reviews in wf_6d12268d-c3b; reviews 1 to 4 had 6, 1, 1 and 1 blocking items.

Review 4 (qa/reviews/GP-2-4.md) found nothing broken. Its one blocking item is a check that was never run. This round runs that check. Change product code only if the check fails.

## Decided (not open to review)

1. **Finding 7 is by design.** With GP-2, a new Bot's prompt lists "Claude Code (claude-code)" in its "Not connected:" line. The line is built in prompt.ts:105 from registry.ts `notEnabled()`.
   - It is the general line for every suggestable plugin a Bot does not have, so the Bot can offer to turn one on.
   - GP-3 has landed. It added a separate one-line hint for a Bot with a known repo, and it did not change this line.
   - So the line stays, and optin test 7 pins it.
   - In the PR body (`P/audit-1219/prs/GP-2.md`), replace every "until GP-3" with this explanation.
2. **The testutil `extraDefaults` fixture stays.** The optin and ownerstart tests already cover the real defaults.
3. **The clipped settings-search placeholder** in the connections shots is not GP-2's. It belongs to NM-I1 (Settings), and NATIVE-MAC.md now says so.

## Blocking

1. **Run the e2e spec on this round's final head.**
   - **Merge first.** Run `git fetch origin`. If origin/build has moved (INT-1224 may land during this round), merge it in with a merge commit, never a rebase. Then rerun the optin, ownerstart and corefold tests.
   - **Build once:**
     - run `node scripts/build-canvas-kit.mjs`, then `electron-vite build`, as your handoff note records;
     - through heavy.sh, run `packages/desktop/e2e/pr/feat-gp-2-general-default.spec.ts` with `--project small-dark` (900x600), then again with `--project large-dark` (1600x1000);
     - every run uses its own PORT, BOATHOUSE_DATA_ROOT and `--user-data-dir`, never port 4000 or the owner's data folders. Check that the spec or config already does this; if not, set them.
   - **Retake the four shots on the final head** into `qa/shots/GP-2/`, replacing the round-2 files under the same names: templates-small-dark, templates-large-dark, connections-small-dark and connections-large-dark.
   - **Add four more shots:**
     - the Connections "Off for new Bots" row with Increase Contrast;
     - the same row with Reduce Transparency, both emulated in your test window;
     - the template picker in light mode;
     - the Connections row in light mode.
   - Open every shot yourself.
   - Put the head hash at the top of each run's log, and list the logs in the handoff note.
2. **PR body.** Update it as Decided 1 says, and add the final head and the logs from Blocking 1.

## Also

- Run the server and desktop typechecks and `pnpm test:scoped --no-e2e` on the final head.
- Take screenshots of your own test window only. Write files only with the Write and Edit tools.
- Update the handoff note `P/audit-1219/handoff/GP-2.md`.

## For review 5

- Run the spec yourself once on the head, through heavy.sh, with at least `--project small-dark`. Wait for a slot: the fixer's logs alone do not close the item.
- Open every shot.
- The decisions above are not open to review.
- When GP-2 passes, it joins the next merge batch. The main session has checked that it merges cleanly with build 2b054bbe1, with the INT-1224 merged tree, and with every INT-1225 head.
