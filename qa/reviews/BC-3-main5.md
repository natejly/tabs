# BC-3 main-session note after four reviews (feat/bc-3-input-windows, 72ac9a477)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 04:10, after reviews 1–4 in wf_9944b577-15b.

Review 4 (qa/reviews/BC-3-4.md) closed the held-key fail-open bug and checked its failing-before proof. Its two blocking items are about the base:
- `pnpm test:scoped --no-e2e` showed 4 failures that nobody had shown to be pre-existing;
- the branch is stale.

It is now 143 commits behind build 05f2bb194. `git merge-tree` against build is clean.

## What the main session already checked

Build 05f2bb194's tree is INT-1225's merged tree. Its full server suite fails 61 tests; the names are in /private/tmp/claude-501/i25-m-server.names.
- **The three slots.test.ts tests review 4 named are on that list, so they fail on build too:**
  - "a provider plugin joins only while a consumer of its slot is enabled…";
  - "an agent-slot provider is available while a daemon of its platform is paired…";
  - "two consumers of one slot bring the provider in once".
- **snapshot.golden.test.ts "params and system blocks per model provider" is not on the list:** it passes on build. After the merge it must pass on BC-3's head. If it fails, it is BC-3's to fix: BC-3's own commits change slots.ts. Or show it failing alone on build.
- **loop.test.ts was cancelled at the 120 s timeout under load.** Re-run it alone.

## Blocking

1. **Merge origin/build 05f2bb194.**
   - Run `git fetch origin`, then merge with a merge commit. Never rebase.
   - The branch and build have two merge bases. git merges cleanly anyway; that is expected.
   - Read the result in every file BC-3 touches, especially tool.ts, docker-display.ts, windows.ts, index.ts and slots.ts.
2. **On the merged head, these pass:**
   - the server typecheck;
   - BC-3's own tests: input-actions, windows, computer-tool, image-bc3, docker-display and refusals;
   - `pnpm test:scoped --no-e2e`;
   - e2e/pr/bc-3-input-windows.spec.ts with small-dark.

   For any red test that is not on build's list, run the file alone in P/wt.noindex/int-1225 (build's tree, installed; only run tests there, never change files) and on the merged head, and compare. If the merge changed hunks that BC-3's tests cover, re-prove the round 4 failing-before proof.
3. **A box still on image :2 must get a clear answer, not a crash.**
   - The spec (lines 59 and 104) says the new tools answer that the image may need a rebuild when xclip or wmctrl is missing.
   - Show the unit test that proves this, for clipboard and window tools on a box without those programs.
   - If there is no such test, add one.

   The owner will not have rebuilt the image when BC-3 first lands.

## Decided

- **Real-box verification does not block BC-3.** That is the gated Docker tests: building image :3 with `pnpm box:build`, the xdotool shapes, `xclip -i` under docker exec, mousepad and gtk-launch.
  - This machine has no running Docker daemon, and no xdotool or xclip.
  - Key commands are now split into separate calls, which removes the chained-argv risk.
  - These checks go into the final report as owner manual QA, with the exact steps from fix-BC-3.md: rebuild with `pnpm box:build`, then use Update for the computer in Settings > Computer.
  - Write those steps in the PR body under "Owner steps after merge".
- **The four minor items go to BC-4.** Each fails closed or matches what middle_click already does:
  - a middle-button mouse_down/up pastes PRIMARY without the password guard;
  - heldKeys and the listed-window cache are never cleared on a Bot delete, a box restart or the end of a turn;
  - key_up matches the exact lower-cased name;
  - SINGLE_KEY accepts xdotool command words.

  Copy them into the "Left for BC-4" section of the PR body and the handoff note.
- **Two rule slips from round 1:**
  - the read-only `git stash list`, which the guard allows by design (`list` and `show` only);
  - a checkout chained after `cd` that the guard blocked.

  Both are recorded; no guard change. Agents still never use `git stash` in any form (RULES.md rule 2).

## Also

- Update the handoff note `P/audit-1219/handoff/BC-3.md` and the PR body `P/audit-1219/prs/BC-3.md`.
- Write files only with the Write and Edit tools.

## For review 5

- Read the merge result in the files above.
- Run test:scoped on the head, and compare its failures with build's list yourself.
- Run the image :2 test.
- When BC-3 passes, BC-4 starts, stacked on its head.
