QF-J: integrations fixes (items 02-11 and 13)

## Summary
- 02, 04, 06, 07: the "has not allowed this Bot" message shows the real settings path; the Gmail own-mail skip compares the parsed From address; a draft card's Send re-checks that the Bot may use the account and that Gmail is at Full; the outbox sweep cancels held sends when the send policy is Block.
- 03, 11: deleting a meeting or a Bot removes its voiceprints unless another meeting or a live recording still uses them; meeting audio upload drops a chunk at once on a 4xx that can never succeed (except 408 and 429).
- 05: avatars are always on; the stored off value (with no UI to undo it) is ignored.
- 08, 09, 10: timeouts on Google revoke and userinfo (15 s) and the transcription call (60 s); the desktop sign-in loopback ignores a callback with the wrong state; text reads from Google are capped at 5 MB while streaming.
- 13: `calendar_create` rejects more than 20 attendees and the preview no longer cuts the list silently. Item 12 was refuted and needed no work.

## Tests
- New: `packages/server/src/plugins/google/qfj.test.ts`, `packages/server/src/plugins/transcription/timeout.test.ts`, `packages/desktop/src/test/qfj.test.ts`; two tests added to `packages/server/src/meetings.test.ts`. The two avatar e2e specs (`feat-avatar`, `feat-chat-activity`) were updated for always-on avatars.
- Review 2: server `tsc --noEmit` and desktop `pnpm typecheck` exit 0 (heavy.sh).
- Review 2: `pnpm test:scoped --no-e2e`: 57 of 57 pass, and 18 of 18 pass.
- Failure proof (review 2): with the 12 changed server sources checked out from build, 3 tests fail (QF-J 03 twice, QF-J 08) and `google/qfj.test.ts` fails to load; the desktop `qfj.test.ts` fails with the desktop sources reverted.
- The e2e specs were not run: Playwright fails to load any spec that imports settingsNav on this Node version (an import attribute for es.json), a baseline problem. They were verified by reading.

## Review
- `audit-1219/qa/reviews/QF-J-1.md` (changes: two e2e specs still drove the removed avatar pref) and `QF-J-2.md` (pass).
- Passing verdict: review 2, head 77deb2424. The branch head is 77deb2424, so it equals the reviewed head.
- At review 2 the branch was 14 commits behind build; `git merge-tree` is clean and the two sides share no changed file.

## Notes
- Behaviour the owner will notice: avatars cannot be switched off (there was no switch); a calendar invite with more than 20 attendees is refused; deleting a meeting also forgets speakers heard only in it; a held email is cancelled, not sent, if the send policy is switched to Block before it is due.
- Open minor items: `docs/avatar.md` line 7 still mentions "the setting"; one e2e test title still says "off"; `senderAddr` does not parse a trailing `(comment)` after `<addr>` (the mail is delivered, not skipped); `retryableUpload` also drops a chunk on 401, 403 and 409; an error callback with no state is ignored by the loopback once a state is expected (it waits for the timeout).
- No UI screenshots: the only UI change removes a dead off branch.
- Merge order: no dependency on the other packages in this batch. Merge build into the branch before merging.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
