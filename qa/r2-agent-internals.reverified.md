# agent-internals re-verified at c097eee62 (read-only, code trace)

- 01 confirmed, high. destructive.ts:58 WRAP lacks stdbuf/caffeinate/watch/arch/setsid etc; ARGFLAGS (60-63) short forms only, `timeout` shifts one operand at :122. `timeout --signal KILL 5 git push -f` still unwraps to "5".
- 02 confirmed, high. botcomputer/policy.ts:77-80 still builds `inner` by dropping all `-` words and durations.
- 03 confirmed, medium. optmem.ts:419-443 unchanged: finally deletes before running.set.
- 04 confirmed, medium. insight/turn.ts:42 JSON.parse of a sliced string unchanged.
- 05 confirmed, medium. prompts.ts:42 OPAQUE still lacks nice, ionice, stdbuf, xcrun, caffeinate, busybox, builtin.
- 06 confirmed, medium. claude-code/policy.ts:576 `xcrun simctl|swift` -> allow; xcrun not in policy WRAP (:328).
- 07 confirmed, medium. goal.ts:8 regex unchanged.
- 08 fixed (mostly). A18 commit a6701c0f6 (merged via bbb43a45d, "latch every tainted turn's sources...label naps") makes memory_nap prefix `[unverified: <source>]` when tainted (optmem/index.ts:60). Scope bot is still not refused in tainted turns, but text is labelled. Residual low.
- 09 confirmed, medium. local/index.ts:29-35 keeps prev.enc; :52 one key for every runtime id.
- 10 confirmed, low. subagents.ts:23-26 refuses at THREADS cap, no eviction; link() still shifts pending.
- 11 plausible, low. heartbeat.ts:152 passes no untrusted; loop.ts:1345 sets untrusted only for source 'routine'. HEARTBEAT_TOOLS still includes web_fetch/web_search (:15).
- 12 confirmed, low. chatprefs/index.ts:110 has only onAgentDelete.
