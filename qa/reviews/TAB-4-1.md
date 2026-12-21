# TAB-4 review 1 (feat/tab-4-engine-editors, c56f93f01)
Verdict: changes.

Base: HEAD contains origin/build (build is an ancestor); `git merge-tree --write-tree origin/build HEAD` is clean. The diff against build includes the stacked TAB-3 commits; I reviewed 84c5560f5..HEAD (24 desktop files).

## Closed items
- Finding 1 (slot order): `fxSlot.of` is first in FileEditor, `fx.of` first in RichField. Failure proof: parent files from 2ee64cf4f with `inlineCompleteHostOrder.test.ts` gives 3 fail, 2 pass; restored with `git checkout HEAD --`, `git status` clean.
- Finding 7 (`req` opts): the client passes `{signal, quiet:true}` and the 3 s timeout; the 401 path with `quiet` does not mark auth expired (net.ts `withAuthRetry`). Verified by reading net.ts and client.ts.
- 429 body parsing: `errorFrom` keeps the raw JSON text as the message when the body has no `.error`, so `JSON.parse(e.message)` in client.ts works. Server `until` is an epoch ms (spend.until), matching the engine's `clock.now()` compare.
- Engine probes (my own file, run and deleted): cap with future `until` pauses then resumes; manual trigger while `slow`-paused asks and shows a ghost; 3 failures block automatic requests for 30 s and the next one fires after; model change drops the cache; the `ghostKeyDecision` table (Tab, Shift-Tab, Ctrl-Tab, Esc with and without ghost, composing, picker open): 6 of 6 pass.
- The 51 package unit tests pass in my run.

## Blocking items
1. **Not verified: the rich composer surface has no screenshot and its e2e can pass without testing anything.**
   - The rich-composer test calls `test.skip(true, ...)` when `.rich-field .cm-content` is not found, and I could not confirm in the fixer's record that it ran. The handoff says "6 of 6" and does not say "5 passed, 1 skipped".
   - The assertion "Esc does not interrupt" is `toBeFocused()`, which also holds if the host's handler did nothing. It does not show that a running turn is not stopped, which is the reason `fieldKeyClaim` exists.
   - The only shots are `ghost-dark.png` and `ghost-light.png`. I opened both. They show the markdown editor in a 900 by 600 window, one line of ghost, no clipping and no overlap. There is no composer shot, no 2 or 3-line ghost shot, no wrapped-line shot, and no shot at the smallest window the app allows.
   - Fix direction: make the composer test fail instead of skipping (enable `richComposer` through the settings API and wait for the field). Start a fake running turn, or assert the stop handler is not called, with a ghost showing and Esc pressed. Add composer-surface shots (dark, light, smallest window, a 3-line ghost) under `audit-1219/shots/TAB-4/`, and open each.
2. **Not verified: the list-item Tab e2e has no failure proof.** The handoff lists it as unrun against the parent order. Finding 1's real-key claim depends on it. Fix direction: commit, check out the parent hosts, run the list-item test (it must fail), and restore.
3. **Not verified by me: the e2e spec.** The heavy queue sat at pressure level 2 for more than 30 minutes, and my typecheck, scoped tests and proofs used the slots. I did not run `tab-1-markdown-editor.spec.ts`. A re-review must run it on small-dark and small-light itself.

## Minor items
- `sanitize` cuts to `maxLines` before the blank check, so with `lines: one` an answer that starts with a newline ("\nnext line") becomes null (probe result: null). Take the first non-empty line instead.
- A `paused` answer whose `until` is in the past pauses the surface until reload (`pausedUntil = 0`). Should retry after a short delay.
- Programmatic document changes (file reload, composer cleared or recalled) go through `engine.changed()` and can trigger a request. Only user events should.
- Undo of an accept re-shows the same ghost from the cache straight away.
- `RichField.tsx` JSX has `}onPasteCapture=` with no space (valid, ugly).
- `inlineCompleteHostOrder` tests 1, 2 and 5 are source-text checks (`indexOf`), so they pin the text, not the behaviour. Only the keymap-order and claimsKey tests are behavioural.
- The PR body and handoff do not say that Alt+Backslash is now claimed by the field (the host handler is skipped for it in the rich composer).

## Commands (logs in /private/tmp/claude-501/s/466517303421/scratchpad/tab4rev1/)
- `tsx --tsconfig tsconfig.web.json --test --test-timeout=120000 src/test/inlineComplete*.test.ts src/test/pluginModules.test.ts`: 51 pass, 0 fail (unit.log).
- `pnpm -C packages/desktop typecheck`: exit 0 (tc.log).
- `pnpm test:scoped --no-e2e`: server 571 of 573 pass with 1 failure, `a steer Codex rejects falls back to a new turn` (the known flake, outside this package); desktop 56 of 56 (scoped.log). Re-run alone: `codex.test.ts` exit 0 (codex.log).
- Failure proof for host order: 3 fail on the parent hosts (proof.log); the tree was restored, `git status` clean (status.log).
- Probe file `zzProbeTab4.test.ts` run (6 pass) and deleted; worktree clean.
