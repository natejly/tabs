# agent-internals verified (2026-12-19, origin/build fcaede318)

Run: destructive.ts unwrap/parse/isDestructive executed under node --experimental-strip-types; optmem race reproduced with a minimal promise-map replica. Rest by code trace (no node_modules in the read-only checkout, so no package tests).

- 01 confirmed (high). unwrap returned name "5" for `timeout --signal KILL 5 git push --force`, "root" for `sudo --user root rm -rf ~`, "X" for `env --unset X git push -f`, "5" for `nice --adjustment 5 rm -rf`, and name stdbuf/caffeinate/watch/arch unchanged. isDestructive false for all. Short forms (`nice -n 5`, `timeout -s KILL 5`) work.
- 02 confirmed (high), code trace. inner drops every `-` word and bare durations, so `nohup curl -X POST -d @f url` loses the POST flags; `timeout -s KILL 10 curl` gives head KILL; `env bash -c x` loses -c; `time sed -i` loses -i in report autonomy.
- 03 confirmed (medium). Replica: async IIFE returns before first await, finally deletes before running.set, so `has('a')` is true with a resolved promise; no other code clears `compressing`.
- 04 confirmed (medium). callsOf JSON.parse of a string sliced to 4000 chars; any longer input throws SyntaxError.
- 05 confirmed (medium). OPAQUE lacks nice, ionice, stdbuf, xcrun, caffeinate, busybox, builtin; claude-code policy unwraps nice so `nice node evil.js` is gray, and the session key Bash:nice satisfies keys.every.
- 06 confirmed (medium). policy.ts:569 returns allow for xcrun swift/simctl; xcrun is not in claude-code WRAP so it is never unwrapped.
- 07 confirmed (medium). Regex `[\w-]*(\s|$)` fails on `:`.
- 08 confirmed by code (medium, arguably low-medium): memory_nap only blocks owner scope; bot scope writes any text via putNode with no source label. Needs the model to call it with the right due range.
- 09 confirmed (medium). saveEndpoint keeps prev.enc when key is undefined, including when url is cleared; makeRuntime passes one key to every runtime id; `Bearer local` otherwise.
- 10 confirmed, low. hold() refuses new thread when 20 are held; entries leave only on link. pending.shift() path only when no spawn id.
- 11 uncertain, low. Heartbeat passes no untrusted flag (loop.ts sets untrusted only for source 'routine'); not exercised because it needs a model run.
- 12 confirmed (low). chatprefs defines onAgentDelete only; onChatCut hook exists in types.ts and other plugins use it.

Refuted: none. Missed defects added: none verified (checked claude-code policy env -u handling, OpenAI request builder, local runtime post; no new defect found).
