# r2 integrations reverified at c097eee62 (static read)
01 fixed: tools.ts:56 DRIVE_QUERY now `\b\w+\s+(contains|=|!=|<|>)\s*'|'..'\s+in\s+parents`; matches `mimeType = '..'`; plain prose goes wrapped. Commit aac315408 (A29). Residual: unquoted `trashed = false` is wrapped (nit).
02 confirmed (low): accounts.ts:31 still single-quoted, literal ${SETTINGS_PATHS.google}.
03 confirmed (medium): routes.ts:160-175 delete and index.ts:54 onAgentDelete never delete meeting_speakers; PUT speakers/:id only renames; diarize.ts:94 comment says stored speakers stay.
04 confirmed (medium): gmail-trigger.ts:94 still substring includes on From.
05 confirmed (low): prefs.ts setAvatarPref has no caller; useAvatarPref (AvatarPresence.tsx:24,41) still honors stored '0'.
06 confirmed (low): widgets.ts:263-272 send action checks policy/halted only, no assertAllowed; holdSend direct.
07 confirmed (low): outbox.ts:158 sweep checks halted only; send-now (211) checks block.
08 confirmed (low): accounts.ts:80 revoke, index.ts:83 userinfo use net.fetch no signal; transcriber.ts:78/40 globalThis.fetch no signal.
09 confirmed (low): loopback.ts:14-27 closes on first /callback regardless of state. Now resolves with error/iss, still no state pinning.
10 confirmed (low): client.ts:314 r.text() whole body for as:'text'; tools.ts:525-526 uses it.
11 confirmed (low): uploadQueue.ts retries every error to MAX_ATTEMPTS=8, no status classification.
12 refuted (stands): phone topic is separate by design; pairing hands ntfy.sh topic (devices/index.ts:353); post(DEFAULT_SERVER...) at :121 matches. Payload text fixed "Check Tabs".
13 confirmed (low): calendar.ts:157 preview slice(0,20) while tool path uses strs(i.attendees) uncapped (edits cap 20 at :182).
