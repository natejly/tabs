# QF-D1 review 1 (PR #1784): verdict CHANGES

Existing tests of the touched modules pass (36/36: mcp-apps, mcppkgguard, viewsec, code-mcp, mcp/elicit). Probe files deleted; git status clean.

## Blocking
1. sec-3-01 (Bot chat) taint is not tied to the context's lifetime. The `/context` route taints only `rec.sessionId` at store time, but `appContext` (plugins/mcp/app.ts) reads stored `modelContext` by agentId only, forever (up to 30 recs), for any session or thread of that Bot. Probe: post context, call `forgetChat` (what Start fresh does): latch is empty, `manifest().context()` still returns the fenced text ("STILL DELIVERED: true"). A new chat, or a side thread (mSessionId differs from rec.sessionId), gets stranger text in the system prompt with no taint. Fix: have `appContext` take the reading session, return the text only for the session it was stored for (rec.sessionId) and clear `modelContext` on forgetChat/New chat; or taint the reading session whenever it emits the block (the hook has `thread`). Add a test: context, then start fresh / other session, assert the block is absent or the new session is tainted.

## Minor
- Elicit secret names: `key`, `apikey`, `credentials`, `auth`, `bearer`, `code`, `tok3n` and the message "enter your key" / "paste the code from your authenticator" are not caught (PR text says key/code are refused). Add `api ?key`, `credentials?`, bare key/code in names. Nested object/array/anyOf properties are not walked.
- lift.ts misses `--pat`, `--pw`, `--jwt`, `-p`, `#token=` fragments, path-embedded secrets, JSON bodies, percent-encoded names. `--key-file`-style flags are sealed (false positive).
- sec-3-05: `strict` (redirect: manual) applies only when auth is not a function (OAuth fetch path ignores it); the redirect test passes on old code, so it proves nothing. Rebinding window acknowledged in PR.
- domainOk accepts `https://*.co.uk`, IP literals (`https://169.254.169.254`, `https://127.0.0.1`).
- open-link opens in `selectedId` (the Bot on screen), not necessarily the card's Bot.

## Passed / checked
- sec-3-02, 3-03 (view:true skips Skip, allow lists, auto rules; keys0 empty so no standing allow), 3-06 (trusted flag on both runner calls), 3-09 URL rules (localhost., 127.x, userinfo, ::ffff, 0.0.0.0 refused; http://[::1] and decimal-IP that normalises to 127.0.0.1 allowed), 3-10 core cases, 3-11 (wildcard/localhost-prefix cases).

## bypassesTried
See structured output.
