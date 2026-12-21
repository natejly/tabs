# bots-vms verified (wt-graph fcaede318)

Confirmed: 01, 02 (medium), 03 (medium), 04 (medium), 05, 06, 07, 08 (low), 09, 11, 12, 13, 14 (low), 16 (low), 17 (low), V1
Uncertain: 15 (missing capability, no accepted decision found; low)
Refuted: 10 (docs/settings-computer-vault.md line 41 and SettingsComputer.tsx say "Applies after Update."; Update recreates the container)

Notes
- 01: docker.ts:322 `!mounted.has(agentId)` skips image comparison after first start; only update()/restore() call forget(). tool.ts:202 and display.ts:28/76 hint says pnpm box:build + reset (reset deletes volumes).
- 02: host gate is denyNonOwner, but an owner-grant code-scope link token is {kind:'owner', scope:'code'} (devices/index.ts:383) and code scope reaches /api/botcomputer/host/. ownerEnv passes unchanged to procs.run (argv undefined, HOME=os.homedir()).
- 04: control.ts post() single attempt, 5 s, console.error only; server halted flag set only by /api/stop-all.
- 06: no PATH repair anywhere in desktop/server (only computer/backend.ts binDirs); runtime.ts defWhich uses process.env.PATH only.
- 07: boxes.ts act() has no lock; docker.ts restore/update/snapshot vs exec->ensure->start0.
- 12: python/tools.ts runSandboxed call passes no signal; sandbox.ts has no abort option.
- V1: botcomputer/remote.ts remote.run checks signal.aborted only before the relay call and creates the origin ProcRec after it returns, so Stop cannot reach a foreground command on a linked host until its timeout (up to 540 s).
- Spot checks of "sound" claims: capture token compare is timing-safe (holds). Container hardening flags hold but only drop NET_RAW and SYS_ADMIN (not ALL); acceptable with no-new-privileges + non-root box user.
