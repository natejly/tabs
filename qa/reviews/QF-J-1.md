# QF-J review 1 (fix/qa-qf-j, 579d70f0e5829365ec02f6b98b4303b1b7e13445)
Verdict: changes.

Base: 0 commits behind origin/build (f1961cda9); `git merge-tree` is clean.

## Closed items (read the diff, probed or covered by passing tests)
- 02: `accounts.ts` message is now a template literal.
- 03: `purgeSpeakers` runs after segment removal in both the delete route and `onAgentDelete`. It keeps speakers still used by any remaining segment or by a live recording, and clears the live state first.
- 04: `senderAddr` probe: `Alice <ALICE@x.com>` gives alice@x.com. `"alice@x.com" <bob@y.com>` gives bob@y.com. A bare address and `<addr>` both parse.
- 06: the card send now checks `allowedFor` and `assertAllowed('gmail','full')`.
- 07: the sweep cancels with why `blocked` when the `gmail_send` policy is block.
- 08: timeouts added on revoke, userinfo and the transcriber, with abort mapped to unreachable.
- 09: wrong state gets 400 and is ignored. `ipc.ts` calls `expectState` from the auth URL.
- 10: `readCapped` probe: it throws past the cap, and returns the exact-cap body and UTF-8 bodies intact. The Content-Length check is in place.
- 11: `retryableUpload` is false only for 4xx other than 408 and 429, and `ApiError.status` is a number. The recorder wires it in.
- 13: more than 20 attendees are rejected in both the tool and the preview.
- 12: refuted, no work.

## Blocking
1. **Stale e2e specs (05).** The fix makes the avatars always on and ignores a stored `boathouse.avatarPresence` value. Two e2e specs still drive the removed stored-value behaviour and were not updated:
   - `packages/desktop/e2e/pr/feat-avatar.spec.ts` lines 15-40 and 61-66: `setPref(page,false)` then `expect(page.locator('.rail .ava-rail')).toHaveCount(0)`. That now fails, because `.ava-rail` is always rendered.
   - `packages/desktop/e2e/pr/feat-chat-activity.spec.ts` lines 36, 110 and 149-154: the `working-off` scenario expects `.ava-mini` count 0 with the pref off. It now gets 1.
   - Repro: run those two specs (`pnpm test:scoped` with e2e), or read the assertions against `AvatarPresence.tsx`.
   - Fix direction: drop the pref-off assertions and the `working-off` scenario. Instead assert that a stored '0' still shows the animated avatar. Update the comments that say the key is "still honoured".
   - `test:scoped --no-e2e` hides this. The round 1 notes do not mention e2e.

## Minor
- `senderAddr` does not parse a trailing comment such as `Alice <alice@x.com> (hi)`. The own-mail skip then misses, so the mail is delivered rather than skipped. The effect is harmless (not skipped, not dropped).
- With `expectState` set, an error callback that has no `state` is answered 400 and ignored. The sign-in then waits for the full timeout instead of failing at once. Before this change that callback resolved or rejected immediately.
- Until `desktop:oauthResult` calls `expectState`, the listener still accepts any state. The window is short and the server checks the state itself.
- I did not re-prove the fail-without-fix step for each added test. The spec records the fixer's proof.

## Commands and results
- `git fetch`, `git rev-list --count HEAD..origin/build` gave 0. `git merge-tree --write-tree` gave a clean tree.
- Probe file in `packages/server/src/plugins/google/` (senderAddr and readCapped): 2 of 2 pass. The file is deleted and `git status` is clean.
- Server `tsc --noEmit`: exit 0.
- Desktop `pnpm typecheck`: clean.
- `pnpm test:scoped --no-e2e` (heavy.sh): 57 tests passed with 0 failures, and 18 passed with 0 failures.
- No core or shared plumbing file changed, so I did not run the full suites.
- I did not run the e2e specs. Blocking item 1 comes from reading the code.
