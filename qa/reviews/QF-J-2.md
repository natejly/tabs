# QF-J review 2 (fix/qa-qf-j, 77deb2424e2d4a681d06e55a7beab92724ed299b)
Verdict: pass.

## Base
- Branch is 14 commits behind origin/build (HEAD has 4 ahead). `git merge-tree --write-tree --name-only origin/build HEAD` is clean, and the two sides share no changed file (54 files on build, 26 on the branch, 0 overlap). Treated as a minor item, not blocking: it merges cleanly.

## Review 1 blocking item
- Stale e2e specs (05): fixed in 77deb2424 (test files only). Read both specs against the new `AvatarPresence.tsx`: `feat-avatar.spec.ts` now asserts `.ava-rail` and the Bot's Crewmate stay visible with a stored '0' (also in the pending-approval test); `feat-chat-activity.spec.ts` test f asserts the mini Bot shows with a stored '0', and the `working-off` scenario and its `prefOff` branch are gone from the CPU test. A grep for `avatarPresence|useAvatarPref|setAvatarPref|avatar/prefs|working-off` finds no product-code users left; the remaining hits are the specs' own localStorage setup and the doc line. I did not run the e2e specs (Electron under a heavy.sh queue that took over 30 minutes per job); this item is verified by reading.

## Closed items (diff read, plus tests)
- 02: template literal in `accounts.ts`.
- 03: `purgeSpeakers` after segment removal in the delete route and `onAgentDelete`; keeps speakers used by remaining segments or live recordings. Two QF-J 03 tests fail on the parent.
- 04: `senderAddr` equality, case-folded.
- 05: `AvatarPresence.tsx` no longer reads a pref; `prefs.ts` and its test removed; `docs/avatar.md` updated.
- 06: card send checks `allowedFor` and `assertAllowed('gmail','full')`, 409 on failure.
- 07: sweep cancels with why `blocked` on a `gmail_send` block policy.
- 08: 15 s on revoke and userinfo, 60 s (injectable) on the transcriber, abort maps to unreachable. QF-J 08 test fails on the parent.
- 09: `startLoopback(ms, expectedState?)` and `expectState`; `ipc.ts` sets it from the auth URL.
- 10: `readCapped` with Content-Length check and a streamed cap.
- 11: `retryableUpload` false only for numeric 4xx other than 408 and 429; wired in `recorder.ts`.
- 13: more than 20 attendees rejected in the tool and the preview.
- 12: refuted, no work.

## Blocking
None.

## Minor
- Branch is 14 commits behind build (clean merge); the main session's merge will pick it up.
- `docs/avatar.md` line 7 still says "with the plugin or the setting off, the sidebar falls back to the flat avatar"; "the setting" no longer exists.
- Test h in `feat-chat-activity.spec.ts` keeps the title "with the mini Bot off, on, and under reduced motion" although the off scenario is gone.
- `retryableUpload` drops a chunk at once on 401, 403 and 409 too (spec-conformant: only 408 and 429 retry). A 401 that survives the net layer's own retry is an auth break, but a brief re-pairing window would now lose audio instead of retrying.
- Carried from review 1: `senderAddr` does not parse a trailing `(comment)` after `<addr>` (the mail is delivered, not skipped); an error callback with no state is ignored by the loopback once a state is expected (waits for the timeout); the listener accepts any state until `desktop:oauthResult` calls `expectState`.

## Commands and results
- `git fetch origin`; `git rev-list --left-right --count origin/build...HEAD` = 14 4; merge-tree clean.
- Server `tsc --noEmit` (heavy.sh): exit 0. Desktop `pnpm typecheck` (heavy.sh): exit 0.
- `pnpm test:scoped --no-e2e` (heavy.sh): 57 tests, 57 pass, 0 fail; 18 tests, 18 pass, 0 fail.
- Fail-without-fix, server: committed HEAD, checked the 12 changed server source files out from f1961cda9, ran `qfj.test.ts`, `transcription/timeout.test.ts`, `meetings.test.ts`: 41 tests, 3 fail plus `google/qfj.test.ts` failing to load (imports of the new `senderAddr` and `readCapped`): QF-J 03 (both tests) and QF-J 08 fail. Restored HEAD.
- Fail-without-fix, desktop: checked the loopback, ipc, AvatarPresence, prefs, uploadQueue and recorder files out from f1961cda9: `src/test/qfj.test.ts` fails (not ok 1). Restored HEAD; one restored stray `prefs.ts` was removed; `git status` is clean at 77deb2424.
- No core or shared plumbing file changed (no loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts, slots.ts, wire.ts, router.ts, protocol types), so no full suites were run.
- No probe files were left in the tree.
