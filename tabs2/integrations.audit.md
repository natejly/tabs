# Integrations and presence audit, round two (origin/build fcaede318)

Scope: google plugin, meetings, transcription, notify/ntfy, webhooks (beyond the limiter), avatar. Dictate anywhere, speech and the notch were cut from the product (README, settings-registry REMOVED_SETTINGS, cutnotch.test.ts), so there is no code to audit; no docs or UI claim them except the archived docs.

## Findings

### integrations-01 (medium, wrong behaviour) drive_search treats plain words as raw Drive queries and real queries as plain text
packages/server/src/plugins/google/tools.ts:502. The test `/\b(contains|=|in parents)\b/` has `\b` on both sides of `=`, so it matches only when `=` sits between two word characters. Verified in node: `mimeType = 'application/pdf'` -> false, `trashed = false` -> false, `name = 'x'` -> false, but `what contains sugar` -> true and `a=b` -> true.
Scenario: the tool description promises that a Drive query is passed through. Bot calls drive_search `mimeType = 'application/pdf'`: it is wrapped as `fullText contains 'mimeType = \'application/pdf\'' ...` and returns nothing. Bot calls drive_search `which invoices contains tax`: sent raw, Google answers 400 "Invalid Value".
Fix: detect a Drive query by field operators (`/\b(name|fullText|mimeType|parents|trashed|modifiedTime|owners|sharedWithMe)\b\s*(=|!=|contains|in|<|>)|\bin\s+parents\b/`), and fall back to the plain-text wrap on a 400 "Invalid Value".
Repro: unit test calling the tool with a fake `net.fetch` and asserting the `q` sent for `mimeType = 'application/pdf'` is unchanged and for `what contains sugar` starts with `fullText contains`. Fails today both ways. Confidence: high.

### integrations-02 (low, false copy) unallowed-account error prints a literal template
packages/server/src/plugins/google/accounts.ts:31. The string `'The owner has not allowed this Bot to use any Google account (${SETTINGS_PATHS.google}).'` is single-quoted, so the Bot and owner read the characters `${SETTINGS_PATHS.google}` instead of the settings path.
Scenario: owner connects Google but unticks every account for a Bot; the Bot calls gmail_search; the error contains `${SETTINGS_PATHS.google}`.
Fix: use a backtick string. Repro: assert `pick()` for such a Bot throws a message that does not contain `${`. Confidence: high (read in source).

### integrations-03 (medium, privacy/data retention) deleting a meeting or Bot never deletes the voiceprints
packages/server/src/plugins/meetings/routes.ts:160 (DELETE), meetings/index.ts:54 (onAgentDelete), meetings/diarize.ts (assignSpeakers). Diarization stores a persistent `meeting_speakers` row per voice with `print` (a spectral voiceprint) and a name, matched across meetings and across Bots. Nothing in the repo deletes a speaker row (grep for `speakers(ctx).del` finds none), no route removes one, and `clearSpeakers` only clears the in-memory map. The delete route comment says it "purges everything else".
Scenario: owner records a call with "Label speakers" on, renames speaker 2 to "Dana", then deletes the meeting. Dana's voiceprint and name remain forever and keep re-identifying her in later meetings of any Bot.
Fix: delete speaker rows no remaining meeting references on meeting delete and onAgentDelete, add `DELETE /api/meetings/speakers/:id` and a "forget voices" control; fix the comment.
Repro: create a meeting with diarized segments, DELETE it, assert `speakers(ctx).list()` is empty. Fails today. Confidence: high.

### integrations-04 (medium, wrong behaviour) Gmail trigger drops mail from any address that ends with the owner's address
packages/server/src/plugins/google/gmail-trigger.ts:94. `from.toLowerCase().includes(a.email.toLowerCase())` is a substring test on the whole From header.
Scenario: owner is `ann@co.com`. Mail from `joann@co.com` or `dann@co.com`, or a list mail whose display name embeds `ann@co.com`, is skipped as "the owner's own mail": the "New email" routine never fires and the cursor moves past it.
Fix: parse the address with `fromHeader()` (widgets.ts) and compare equal, case-insensitive. Repro: fake history with a message `From: joann@co.com`, owner `ann@co.com`, assert the trigger fires. Fails today. Confidence: high.

### integrations-05 (low, stale state vs. removed setting) a device that once turned avatars off can never turn them back on
packages/desktop/src/renderer/src/plugins/avatar/prefs.ts. REMOVED_SETTINGS says "avatars are always animated" and there is no caller of `setAvatarPref` anywhere in desktop (grep), yet `useAvatarPref` still reads localStorage `boathouse.avatarPresence`. A value `'0'` saved by the old toggle keeps RailAva and MiniAva on a still frame (MiniAva renders nothing), with no UI to change it.
Fix: drop the pref (always on) and remove the key on boot; delete `setAvatarPref`. Repro: set the key to '0', render RailAva, assert it is animated. Confidence: high.

### integrations-06 (low, wrong behaviour) draft card Send queues a mail that is bound to fail for a Draft-level account
packages/server/src/plugins/google/widgets.ts:263 (send action). The tool path runs `assertAllowed(a,'gmail','full')`; the card path calls `holdSend` directly. For an account at Read+draft, the card says "Queued, sends in 90 s", the held row and "Email about to send" appear, and the sweep later fails in the `g()` backstop (send needs Full). The owner sees a failure 90 s after being told it was queued (hold 0 throws immediately).
Fix: call `assertAllowed(a, 'gmail', 'full')` at the top of the send action. Repro: account perms gmail:'draft', run the send action, expect a 409/403 before anything is queued. Confidence: high.

### integrations-07 (low, wrong behaviour) held send ignores the Apps Block policy that Send now enforces
packages/server/src/plugins/google/outbox.ts:149 (sweep). `send-now` and the draft Send action refuse when `plugins.policy('google','gmail_send') === 'block'`; the sweep that actually sends a held mail does not. Owner queues a send, sees the card, sets gmail_send to Block during the 90 s hold, and the mail still goes out. (Halted is handled; block is not.)
Fix: in sweep, treat block like halted (cancel with `why: 'blocked'`). Repro: queue, set policy block, run sweep after dueAt, assert status cancelled. Confidence: medium-high.

### integrations-08 (low, availability) network calls with no timeout: Google revoke and userinfo, OpenAI transcription
google/accounts.ts:78 (`revoke` uses `net.fetch` directly and is awaited before the account is deleted), google/index.ts:83 (userinfo during sign-in finish), transcription/transcriber.ts:40 (`o.fetch` with no signal). Every other Google call goes through `fetchWithPolicy` with a 30 s timeout. On a blackholed network the account removal or sign-in request hangs for undici's default (minutes), and a stuck transcription call holds the meeting chunk handler and the `inflight` set, so `finish()` waits up to `endWaitMs` (10 min) before summarizing.
Fix: wrap with `fetchWithPolicy` or `AbortSignal.timeout` (30 s for Google, 60 s for transcription). Repro: fake fetch that never resolves; assert removeAccount resolves within the timeout. Confidence: medium.

### integrations-09 (low, security hardening) OAuth loopback closes on the first request, whatever its state
packages/desktop/src/main/loopback.ts:19. Any request to `http://127.0.0.1:<port>/callback` (another local process, or a web page issuing a no-cors GET to a guessed port) ends the listener; with a wrong or missing state the flow fails, and the genuine redirect from Google then hits a closed port. The server rejects the bogus state in `takeAuth`, so no account is linked, but sign-in can be made to fail repeatedly.
Fix: pass the expected state into `startLoopback` and ignore (404) callbacks whose state differs. Repro: start the listener, GET `/callback?code=x&state=bad`, then GET the right one; the second should still resolve. Confidence: medium.

### integrations-10 (low, resource use) drive_read of a big text file is read whole into memory
google/tools.ts:523-524. `as: 'text'` does `r.text()` for exports and for `alt=media` of any `text/*`, `*json`, `*xml` file, then truncates to 20 KB. A multi-GB log or JSON file in Drive is fully buffered. Binary docs correctly stream to disk.
Fix: stream through `as:'file'` or read at most N bytes from the body. Repro: fake Google body of 200 MB, assert peak RSS stays small. Confidence: medium.

### integrations-11 (low, wrong behaviour) meeting audio upload retries permanent errors and can drop good audio
desktop renderer plugins/meetings/lib/uploadQueue.ts. Every failure, including 413, 415, 404 and 409 (meeting stale or deleted), is retried 8 times with backoff up to 30 s (about 90 s per chunk) in a strict FIFO. One permanently rejected chunk stalls the ones behind it, and the 20-item cap then drops the oldest good chunks and sets "lost".
Fix: let `send` classify; give up at once on 4xx other than 408/429. Repro: queue a chunk whose send rejects with status 413 followed by 3 good ones; the good ones should upload without waiting 90 s. Confidence: medium.

### integrations-12 (low, privacy/consistency) phone ping ignores the owner's configured ntfy server
devices/index.ts:120 posts to `DEFAULT_SERVER` (https://ntfy.sh) with its own topic, while Settings lets the owner set a private ntfy server for the notify plugin. An owner who self-hosts for privacy still sends a `click` URL carrying the tunnel origin plus agent and entry ids to the public ntfy.sh (the text is the fixed "Check Tabs"). The same event can also buzz twice (notify `ringFor` plus this ping).
Fix: use `config(ctx)?.server ?? DEFAULT_SERVER` or document the exception. Repro: configure server https://ntfy.example, trigger an approval entry, assert the ping URL host. Confidence: medium (design intent unclear).

### integrations-13 (low, approval integrity) calendar approval preview shows 20 attendees, the call invites all of them
google/calendar.ts:157 caps the preview's attendees at 20 (and each at 200 chars) while calendar_create/update run `strs(i.attendees)` with no cap. The review card is what the owner approves; a Bot that passes 25 addresses gets 5 invitations the owner never saw on the card (the raw JSON detail is only in the secondary view).
Fix: refuse more than 20 attendees in the tool (as `validateEdits` already does for edits) or show "+N more". Repro: calendar_create with 25 attendees; expect an error or a preview listing 25. Confidence: medium.

## Round-one overlap
- Webhook limiter and audit volume are automation-jobs-04 / automation-jobs-15 (A36); not repeated. Beyond them the webhook path is sound (see below).
- notify push cap and routine push counts are in A26; not repeated.

## Checked and found sound
- Google OAuth: PKCE S256, 10 min TTL, state single-use, loopback-only redirect check, pending map capped at 20; refresh token sealed at rest; per-account single-flight refresh; invalid_grant re-read guards a concurrent Reconnect; revoke on removal; scope table and `granted` check; per-account perms enforced in `withAccount` for tool, trusted-click, From-override and approval summary paths; account owner gating (denyNonOwner) on client, perms, hold, bot lists, connect, disconnect.
- Outbox: claim/inflight single-send guarantee, crash after Gmail accepted never auto-resent, stale >10 min not sent, halted cancels, header injection impossible (plain-address validation, folded subject), read-back verify.
- Untrusted tagging for Gmail, calendar, Drive, Docs, Sheets, meeting transcript and search; invite-derived meeting titles taint; webhook payload runs as `untrusted` routine input; rejected webhook requests are all the same 404 with constant-time compare.
- Meetings: chunk size cap (header and streamed), per-meeting rate limit 60/min, one recording at a time, deletion during summarize writes nothing back, owner-note lines guard in `withNotes`.
- Whisper: models verified against pinned sha256, execFile with argument arrays (no shell), temp files removed in finally, `--prompt` passed as a value.
- ntfy: https-only server (loopback http allowed), topic validated, title/message redacted, 5 s timeout, 20 per hour per Bot, tool gated when tainted, config routes owner-only.

## Not covered
Google cards.ts/present.ts/created.ts rendering paths, calendar edit validation beyond validateEdits reading, desktop overlay window and SCK native helper (Swift), meetings assist/live/qcheck model prompts, diarization accuracy, iOS notification handling, packaged-app behaviour, and anything needing a live Google, OpenAI or ntfy account. No tests were run (read-only static pass; integrations-01 regex confirmed with node).
