# integrations verified (read-only trace, no experiments run; code at wt-graph fcaede318)

01 confirmed (medium): tools.ts:502 regex needs \b both sides; " = " has no boundary so `mimeType = 'x'` is wrapped as fullText; `contains` in prose or `a=b` goes raw.
02 confirmed (low): accounts.ts:31 single-quoted string, literal ${SETTINGS_PATHS.google}.
03 confirmed (medium): meetings delete route and onAgentDelete never touch meeting_speakers; clearSpeakers only drops in-memory state; no route deletes a speaker.
04 confirmed (medium): gmail-trigger.ts:94 uses includes(); fromHeader exists in widgets.ts:347.
05 confirmed (low): setAvatarPref has no caller; useAvatarPref still reads the key.
06 confirmed (low): widgets.ts send action skips assertAllowed; g() backstop (client.ts:298) only fails at send time after the hold.
07 confirmed (low): sweep checks halted only; send-now and card send check policy block.
08 confirmed (low): revoke, USERINFO fetch, and transcriber (index.ts:78 uses globalThis.fetch, no signal) have no timeout. Google API calls themselves use 30 s.
09 confirmed (low): loopback closes on any /callback request regardless of state.
10 confirmed (low): g(as:'text') does r.text() on the whole body before text() truncates.
11 confirmed (low): uploadQueue retries every error 8 times, strict FIFO, no classification.
12 refuted: the phone topic is a separate channel by design; pairing hands the phone ntfy://ntfy.sh/<topic> (devices/index.ts:343), so the ping must go to ntfy.sh. Payload carries no text. Double-buzz not verified.
13 confirmed (low, maybe nit): review slices to 20 (calendar.ts:157) while create sends all; the approval summary string does list every attendee, so the owner may still see them there (not verified which the UI shows).

Missed defects: none added in the time spent.
