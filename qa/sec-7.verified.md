# sec-7 verified (c097eee6)
- sec-7-01 confirmed high: destructive.ts ARGFLAGS lacks --signal etc.; timeout shifts the flag value then eats the duration, program becomes `5`; stbuf/caffeinate/setsid missing from WRAP; env -S returns undefined -> check() false.
- sec-7-02 confirmed high: botcomputer/policy.ts:78 drops every '-' arg and bare numbers, so `nohup curl -X POST` -> `curl POST ...` (posts false); `env bash -c` loses -c.
- sec-7-03 confirmed medium: prompts.ts OPAQUE omits nice/xcrun/stdbuf; allowKeys stores Bash:nice; key match at line 238 precedes rule evaluation.
- sec-7-04 confirmed medium: claude-code/policy.ts:576 A() for xcrun simctl|swift with any args.
- sec-7-05 confirmed medium (engine acceptance unverified): goal.ts regex `[\w-]*(\s|$)` rejects `:` in name so `/a:b x` passes.
- sec-7-06 plausible medium: PATHISH anchored, `>/path` token unmatched; no sandbox on hosts without bwrap (isolation falls back to policy).
- sec-7-07 plausible low: runAutomatic gated by repo.projectScripts + untainted owner session, but no hash pin.
- sec-7-08 plausible low: schedtools gated by agentSchedules switch and taint check; no card, by design of switch.
- sec-7-09 plausible low: not traced to plan card.
