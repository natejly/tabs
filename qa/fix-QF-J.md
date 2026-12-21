# QF-J: Integrations

Worktree `P/wt.noindex/qf-qf-j`, branch `fix/qa-qf-j`, from origin/build f1961cda9.
Source: `qa/r2-integrations.reverified.md`, items 02-11 and 13 (01 fixed in aac315408; 12 refuted and stands). Every item was re-read against the worktree code (static read plus targeted greps; no product code changed in this step).

All paths below are under `packages/`.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| 02 | confirmed (low) | server/src/plugins/google/accounts.ts:31 | The "has not allowed this Bot" message is in single quotes, so the user sees the literal `${SETTINGS_PATHS.google}`. Make it a template literal. |
| 03 | confirmed (medium) | server/src/plugins/meetings/routes.ts:160-175 (delete), meetings/index.ts:54 (`onAgentDelete`), meetings/diarize.ts:94 | Deleting a meeting or a Bot leaves its voiceprints in `meeting_speakers`. Fix: a `purgeSpeakers(ctx, segmentSpeakerIds)` helper in the meetings plugin. Before the segments are removed, collect the speaker ids they use. After removal, delete each speaker that no remaining segment (any meeting) references. A speaker shared with a surviving meeting is kept, so cross-meeting naming still works. Call it from both the delete route and `onAgentDelete`; update the stale comment in diarize.ts. |
| 04 | confirmed (low) | server/src/plugins/google/gmail-trigger.ts:94 | The own-mail skip uses `from.includes(a.email)`, so `bob+a.email@evil` or a display name containing the owner's address is skipped, and a sender like `xalice@x.com` for account `alice@x.com` is skipped. Fix: parse the address out of the From header (`<addr>` or bare) and compare it equal, case-folded. |
| 05 | confirmed (low) | desktop/src/renderer/src/plugins/avatar/prefs.ts:18, AvatarPresence.tsx:24,41 | `setAvatarPref` has no caller, yet a stored `'0'` still turns the avatars off with no UI to undo it. Decision: no toggle exists in the product, so the avatars are always on. Remove the stored-value read (keep the module exporting `useAvatarPref() === true` only if a caller needs it; otherwise delete the module and the `on` branches). Stale `'0'` values are ignored. |
| 06 | confirmed (low) | server/src/plugins/google/widgets.ts:263-272 | The card `send` action checks policy and halted only, then calls `holdSend`. Fix: also run `assertAllowed` (the same gate the tool path uses) for the account and the Bot behind the card, so a Bot that lost access to the account, or an account whose Gmail level dropped below Full, cannot send through an old card. |
| 07 | confirmed (low) | server/src/plugins/google/outbox.ts:158 | The sweep cancels on `halted` but not on a `gmail_send` policy of `block`; send-now (line 211) does check it. Fix: in the sweep, cancel with why `blocked` (audit `google_send_cancelled`) when the policy is `block`. |
| 08 | confirmed (low) | server/src/plugins/google/accounts.ts:80 (revoke), google/index.ts:83 (userinfo), server/src/plugins/transcription/transcriber.ts:40 and :78 | The calls have no timeout, so a stalled network call hangs removal, sign-in or a transcription chunk. Fix: `AbortSignal.timeout(15_000)` on revoke and userinfo; `AbortSignal.timeout(60_000)` on the transcriber call (audio upload). A timeout is treated as offline: revoke still forgets the token; transcriber maps it to `unreachable()`. |
| 09 | confirmed (low) | desktop/src/main/loopback.ts:14-27 | The listener closes on the first `/callback` whatever its state, so a stray request to the loopback port (a local page) ends the sign-in. Fix: `startLoopback(ms, expectedState?)`; a callback whose state differs is answered 400 and ignored (listener stays open until the timeout). Callers that know the state (OAuth start) pass it; those that do not keep today's behaviour. |
| 10 | confirmed (low) | server/src/plugins/google/client.ts:322, google/tools.ts:525-526 | `as: 'text'` reads the whole body into memory before any cap. Fix: a streaming read with a byte cap (new `maxBytes` option, default 5 MB for text) that aborts and throws "too large" past the cap; the tool applies its own smaller limit on the output afterwards. |
| 11 | confirmed (low) | desktop/src/renderer/src/plugins/meetings/lib/uploadQueue.ts:21-23 | Every error retries 8 times with up to 30 s backoff, even a 4xx that can never succeed (413, 404 after the meeting was deleted). Fix: a `retryable(err)` hook in the queue deps; the recorder passes one that returns false for `ApiError` 4xx except 408 and 429. A non-retryable error marks `lost` at once and moves to the next item. |
| 12 | refuted (stands) | devices/index.ts:353, :121 | The phone topic is separate by design, and the payload text is fixed. No work. |
| 13 | confirmed (low) | server/src/plugins/google/calendar.ts:157 vs google/tools.ts:333 | The preview card caps attendees at 20, but the tool path sends every attendee (uncapped), so the owner approves a list shorter than what is sent. Fix: the tool path rejects more than 20 attendees (same message as the edits path: "at most 20"), and the preview no longer slices silently. |

## Tests planned

Each fails without its fix (proved by checking out the parent's source files, per pkg-common).

- 02: `accounts` test: the not-allowed error text contains the real settings path and no `${`.
- 03: meetings route test: delete a meeting with two speakers, one also used by a second meeting; only the unshared one is removed. Agent delete likewise.
- 04: gmail-trigger test: From `"alice@x.com" <bob@y.com>` and `xalice@x.com` are delivered; `Alice <ALICE@x.com>` is skipped.
- 05: avatar prefs test: stored `'0'` still reads on.
- 06: widgets test: card send refused when the Bot is not allowed the account or the level is below Full.
- 07: outbox test: a held send is cancelled by the sweep when policy is `block`.
- 08: transcriber test with a fetch that waits for its signal and a short timeout override; revoke likewise (injectable timeout).
- 09: loopback test: wrong state is ignored with 400, then the right state resolves.
- 10: client test: a body past the cap throws and stops reading.
- 11: uploadQueue test: a 4xx drops after one attempt and sets `lost`; a 500 and a 429 still retry.
- 13: calendar tool test: 21 attendees rejected, 20 accepted.

## Risks

- 03: deleting a speaker that a live meeting is still matching against. The helper skips speakers present in the in-memory live state of any recording meeting.
- 05: removing the module touches the sidebar and chat status row; the check is a render test plus a typecheck.
- 09: a caller that does not know the state must keep working; the new argument is optional.
- 10: Drive export bodies over the cap now error instead of loading; the cap is above any real doc export the tool already truncates.

## Owner calls

None. Product choices made here: avatars are always on (05); speakers shared with a surviving meeting are kept on delete (03).

Checks to run at the end: server and desktop full suites plus typecheck for both packages (through heavy.sh).

## Round 1

Items 02-11 and 13 fixed (12 stands as refuted). Paths under `packages/`.

- 02 `server/src/plugins/google/accounts.ts`: the message is a template literal.
- 03 `server/src/plugins/meetings/{diarize,routes,index}.ts`: new `purgeSpeakers(ctx, ids)`; called after segments are removed by the delete route and `onAgentDelete`. Keeps any speaker still used by a remaining segment or by a live in-memory recording. Stale comment updated.
- 04 `google/gmail-trigger.ts`: `senderAddr(from)` parses `<addr>` or bare address; own-mail skip is equality, case-folded.
- 05 `desktop/.../avatar/AvatarPresence.tsx`, `prefs.ts` deleted, `docs/avatar.md`: avatars always on; stored `'0'` ignored. Removed the stale prefs test from `avatarMood.test.ts`.
- 06 `google/widgets.ts`: card `send` checks the Bot is still allowed the account and runs `assertAllowed(a, 'gmail', 'full')` (409 on failure).
- 07 `google/outbox.ts`: sweep cancels a held send with why `blocked` when `gmail_send` policy is block.
- 08 `google/accounts.ts` (revoke, 15 s), `google/index.ts` (userinfo, 15 s), `transcription/transcriber.ts` (60 s, injectable `timeoutMs`; abort maps to `unreachable()`).
- 09 `desktop/src/main/loopback.ts`, `ipc.ts`: `startLoopback(ms, expectedState?)` plus `expectState(state)`; a callback with another state gets 400 and is ignored. The OAuth start does not know the state when the listener starts, so `desktop:oauthResult` reads `state` from the auth URL and calls `expectState` before returning the result. Callers without a state behave as before.
- 10 `google/client.ts`: `readCapped` streams a text body with a byte cap (`maxBytes`, default 5 MB), cancels and throws "too large"; also checks Content-Length.
- 11 `desktop/.../meetings/lib/uploadQueue.ts`, `recorder.ts`: `retryable` hook; `retryableUpload` is false for 4xx except 408 and 429; such a chunk sets `lost` and the queue moves on.
- 13 `google/tools.ts`, `google/calendar.ts`: `calendar_create` and the preview reject more than 20 attendees ("at most 20"); the preview no longer slices silently.

Bug caught while testing: `MeetingSegment.speaker` is a string, so the first draft of `purgeSpeakers` iterated its characters. Fixed to use the string.

Tests (all new, in `server/src/plugins/google/qfj.test.ts` for 02, 04, 06, 07, 08, 10, 13; `server/src/plugins/transcription/timeout.test.ts` for 08; `server/src/meetings.test.ts` for 03; `desktop/src/test/qfj.test.ts` for 05, 09, 11).
Proof: committed d8d2b49d8, then checked the parent (f1961cda9) versions of every fixed source file out: `qfj.test.ts` (server) failed to load (0 pass), `timeout.test.ts` failed, the two `QF-J 03` tests failed (0 pass, 2 fail), desktop `qfj.test.ts` failed (0 pass, 1 fail). Restored HEAD and confirmed a clean tree.

Full runs (heavy.sh, at HEAD): server `pnpm test` 6567 tests, 6466 pass, 57 fail (none in files this package touched; the failures are B12 retry, daemon/linked-computer, attended-only and similar tests that also fail or flake on the baseline, run under heavy load); `QF-J 08` failed once in the full run because `AbortSignal.timeout` does not hold the event loop open, fixed in the test with a keep-alive timer and re-run green. Desktop `pnpm test` 2717 tests, 2686 pass, 31 fail (source-scan and locale tests: appChords sidebar2 cheat sheet, es locale key, G-05/G-09 font rules, relative imports of daemon files, and the rest of the baseline's 28; none touch avatar, loopback or uploadQueue). Typecheck: server and desktop clean.

Round 2 (review blocking item 1, stale e2e specs for 05): see the "Round 2" section at the end of this file.

Left out: no wiring of the revoke timeout test beyond checking an abort signal is passed (a stalled-fetch test would need an injectable timeout in `net`). Decision: avatars always on (05); shared speakers kept (03).

## Round 2

Review 1 blocking item: two e2e specs still tested the removed avatar off behaviour (05). Fixed, test files only (`packages/desktop/e2e/pr/`):

- `feat-avatar.spec.ts`: the sidebar test now sets a stored '0' and asserts the animated `.ava-rail` and the Bot's Crewmate still show; the pending-approval test asserts the avatar stays visible with a stored '0' (card still pending). Comments and titles updated.
- `feat-chat-activity.spec.ts`: test f now asserts the mini Bot shows with a stored '0'; the `working-off` CPU scenario and its `prefOff` branch are removed (the mini count is always 1).

These specs are the proof: against the parent's AvatarPresence (pref honoured) the new assertions would fail. Verification: see the result block below.

Minor review items (senderAddr trailing comment, loopback error callback without state, listener open before expectState) left: harmless per the review, no cheap safe fix.
