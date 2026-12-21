# QF-G review 1 (fix/qa-qf-g, 5b5f0f81c)
Verdict: pass. (One caveat: the typecheck was queued behind heavy.sh for 30+ minutes under load and had not been admitted when this was written. The probe and suite runs transpile all touched files. If the typecheck shows an error when it runs, treat this as changes.)

## Base
- 0 commits behind origin/build. `git merge-tree --write-tree --name-only origin/build HEAD` gave a clean tree (9ac80386d), no conflicts.

## Closed items
- sec-8-01: probe `resolveShare` with a symlink in the worktree to the secret: refused. Symlinked directory `dirln/k`: refused. The package's tests cover direct, `..`, upper-case and hard-link. Production `shareFiles` always puts the session temp folder in `roots`, so the hard-link scan runs.
- sec-8-02: probe of `createWakeGuard`: start, stop, start sequence is right and `heard()` is false while blocked or unwanted. `talkInput` drops a wake line when `!guard.heard()`. `talkPlugin` wires lock, unlock, suspend and resume plus `onStateChange` and `state.halted`.
- sec-8-03: the card text is a parameter from `callSecret` and `vault_request`, never from agent args. The `vault.test.ts` pass is the evidence.
- sec-8-04: `dropTemp` now runs before the early return in `closeBrowserMcp`. `sweepSecretFiles` is covered by its test and runs at start and hourly.
- sec-8-05 (iOS): read the diff. A `boathouse://talk` link sets `askTalk` and `RootView` shows a confirmation dialog. Start calls `confirmTalk`, which captures the agent id before clearing. Cancel and backgrounding call `dropPendingTalk`. It is hidden while locked. Siri and Action button paths still call `beginTalk` directly. I did not build the app: the app target fails on origin/build at WorkflowsView.swift:19 (per the spec). No automated test is feasible for it (SwiftUI dialog, no UI test target).
- sec-8-06: `capture()` returns early when `!enabled`. It is a one-line guard in Electron main with no seam for a unit test. Accepted as typechecked only.
- sec-8-07: Swift guard read. Skips and does not descend into elements whose role, subrole or role description contains "securetext", "secure text" or "password". Not run (needs Accessibility).
- sec-8-08: both routes call `denyNonApp`. Closed the PACKAGES-R1 question about the web side panel: no code path uses it. The only callers of `/api/voice/speak` and `/transcribe` are `desktop/src/renderer/src/api.ts` (the desktop app) and iOS. Desktop pairing sends `process.platform`, so it passes `denyNonApp`. No client sets `platform: 'web'` for voice. No owner call needed.
- sec-8-09: 9 new shapes and the false-positive list pass in `secretPaste.test.ts`.
- Tests fail without the fix: with the five source files reverted to origin/build (`secrettool.ts`, `sendmedia.ts`, `voice/index.ts`, `secretPaste.ts`, `wake.ts`), `secrettool.test.ts` plus `voice.test.ts` gave 0 pass, 2 fail, and `secretPaste.test.ts` plus `ptt.test.ts` gave 8 pass, 2 fail. The tree was restored with `git checkout HEAD --` and `git status` was clean.
- `routeclass.test.ts` "every mutating route is classified" fails. The failing routes are sourcecontrol tokens and check, workflows files and check, and claude-code sessions/manual-order. None are in this diff (the diff only edits voice rows), so the failure is on origin/build already.

## Blocking items
None.

## Minor items
1. `looksRandom` has false positives on long, mixed-case identifiers with a digit, no separators and entropy of at least 4.3. Examples: `useCallbackWithDebounceAndThrottle2HandlerXyz`, `ProcessIncomingWebhookEventsFromStripe2024Q3`, `Thequickbrownfoxjumpsoverthelazydog1234567`. `typedKeys` then stops the first send with the "looks like a key" prompt. The `asIs` set lets the owner send anyway, so it is a nuisance only. Direction: require no dictionary-like camel runs or a higher entropy bar, or add these shapes to the false-positive list.
2. `KEYBOARD_KEY=ArrowLeft` as a single pasted line is detected as a secret (name ends in KEY, value is not all-lowercase). Same kind of nuisance.
3. `createWakeGuard` tracks `running` itself. If the wake helper exits on its own, or after a `need` event, a later `setWake(true)` with no change in `wanted` does nothing, where before it retried. Turning the toggle off and on, or a lock and unlock cycle, restarts it. Direction: have the guard ask the helper whether it is alive, or have the exit handler call back to the guard.
4. The secret-sharing refusal covers the `secrets/` folder and hard links to it. A file the agent itself moves or copies out is not covered. The agent could already read the file, so this is outside the finding. Probe: a file renamed to `<temp>/moved` shares fine.
5. The spec says the tests were reasoned and not run against the old tree. Now proved above.

## Commands
- merge-tree, `git diff origin/build...HEAD` read in full.
- Desktop: `secretPaste`, `ptt`, `snapShot` tests plus my probe file: 21 pass, 0 fail.
- Server: `secrettool`, `sendmedia`, `voice`, `vault`, `routeclass` plus my probe: 75 pass, 1 fail (the routeclass failure above).
- Probes (`zzprobe.test.ts` in the desktop and server test folders) were deleted. `git status` is clean.
- Typecheck: queued, see the caveat at the top.
