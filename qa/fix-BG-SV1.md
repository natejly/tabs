# BG-SV1: server sign-in, CLI, container and engine tests

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv1`, branch `fix/bg-server-engines-cli`.
Owned names: `audit-1219/baseline/build-68a506a21/bg-sv1.names` (36 names).

## Scope

Make the 36 failing server unit tests pass hermetically, with no change to product behaviour.
The tests that sign in or probe a CLI already run against a fake CLI (`claude-plan/fakecli.mjs`, `cursor-cli/fakecursor.mjs`) or an injected probe. They never read a real CLI's auth or config files and never call a real sign-in.

## Base and merge

- Branch started at the WIP head `8804189e7` (fix/base-green-server-coding, 12 files), then `git merge origin/build` (68a506a21) at commit `9137b51b8`.
- The merge had 3 content conflicts. All three are resolved to build's side:
  - `botwake.ts`: build already broke the `botwake -> machines -> automove -> runner -> delegate -> botwake` import cycle by moving `ownerStop` to `savehooks.ts`.
  - `remoteengine.test.ts`: build's assertion `/^Cursor stopped this turn: a force push or hard reset\.$/` replaces the WIP's two assertions.
  - `settings.test.ts`: build already lists the new manifest keys.
- WIP leftovers dropped because build supersedes them: `ownerstop.ts` (deleted), the `ownerStop` imports in `delegate.ts` and `endsession.ts` (back to build's), and the `remoteengine.test.ts` / `settings.test.ts` edits. Left as importing `./ownerstop.js` they would have split `ownerStop` into two objects, so Stop would never reach the helpers.
- WIP test edits kept, each verified against the current product (all pass alone):
  - `handoff.test.ts` "strict optional-parameter budget": 15 becomes 16 (the `sessions` parameter). **The owned name says "15 optional parameters"; the test is now titled "16 optional parameters". Keep the new title and update the names file.**
  - `phrases.test.ts` "Stopped" becomes "Ended"; `remotespawn.test.ts` route `/diff` becomes `/git`; `remoteshell.test.ts` store stub; `migrate.test.ts` restart note is an audit line; `delegate.test.ts` model list has `fable`.

## How each name was classified

Method: ran the owned files at the merged tree (run 1, all files in one `tsx --test` process), then each failing file alone with `--test-concurrency=1`. The machine load average was 200 to 400 during run 1 and the heavy.sh queue held about 35 jobs.

### Already passing at the merged tree, no change (24 names)

Fixed by build or by the kept WIP edits. All passed in run 1 and again alone.

- 11 `authentication_failed raises ConfigError ...` (client.test.ts; passes alone)
- 13 `status: signed in reads only plan...`, `status: signed out (the CLI exits 1...)`
- `Claude Code on its own login is not ready...`, `an engine the cached list still shows as ready...` (ownerstart.test.ts)
- `adopt refuses what it must...` (import.test.ts)
- `b. "use codex"...`, `d/e/f/g. one running session...` (phrases.test.ts, kept WIP edit "Ended")
- `the Bot names an account by words...` (profiles.test.ts)
- `a remote session's terminal is a pty shell...` (remoteshell.test.ts, kept WIP store stub)
- `server-disk session routes answer a remote session plainly...` (remotespawn.test.ts, kept WIP route rename)
- `the code tool stays inside the strict optional-parameter budget` (handoff.test.ts, now 16)
- `parity C10: GET /start-engines ...`, `prepare maps the owner's words...` (tools.test.ts; passes alone)
- `sandbox engine: Docker is only ready when the docker CLI is on PATH` (computer.test.ts; passes alone)
- `container CLI: ready only when container is on PATH`, `choosing Apple containers persists...` (apple-container.test.ts), `a saved apple-container setting runs on Docker off macOS...`, `findCli: PATH first, then the extra bin dirs...` (setup.test.ts). These stub PATH, so the real `docker`, `container` and `codex` in /opt/homebrew/bin do not leak in.
- `touching a non-chosen engine never wipes the active index` (retrieval/index.test.ts), `embed model: downloaded to the models dir...` (retrieval/llama.test.ts)
- `sign-in: a failing CLI`, `a pasted code`, `keeps the printed URL`, `timeout makes the state recoverable` (signin.test.ts)
- `status serves the get_usage windows`, `without a usage answer, status falls back...` (windows.test.ts)

### Load flakes (5 names, pass alone)

In run 1 they hit `waitFor timed out` (5 s, `testutil.ts`) while 6 fake CLIs and a Hono server started under load 400. Run alone, sequentially: `steer.test.ts` and `status.test.ts` pass (18 of 19), `providers.test.ts` and `client.test.ts` pass (50 of 50 with the first run's two files together).

| name | file | state alone |
|---|---|---|
| `Stop all reaches the plugin ...` | claude-plan/providers.test.ts | passes in run 3 (failed once in run 2 while the machine was still at load 85) |
| `13. status: an unreadable auth check keeps the last answer...` | claude-plan/status.test.ts:71 | passes alone. It also polls the fake's log with a fixed 50 ms x 100 loop plus a fixed 400 ms settle |
| `pending: Stop drops nothing from the transcript and starts nothing` | claude-plan/steer.test.ts | passes alone |
| `pending: a steer the dead CLI never read is not lost either` | claude-plan/steer.test.ts | passes alone |

Fix plan: replace the fixed waits with event waits where they are cheap, and raise only the `waitFor` default used for "a fake CLI process started and parked" from 5 s to 20 s in `testutil.ts` (a ceiling, not a delay: passing tests do not get slower). Where a test already waits on `r.of('stdin')` or the fake's log, wait on that condition with the larger ceiling. No assertion changes. The `status.test.ts:71` loops get the same ceiling and drop the unconditional 400 ms sleep by waiting for the cached state to change.

### Environment (4 names): no `cursor-agent` on this machine

`pickEngine` -> `cursor-cli` `admit()` -> `resolveCursor()` finds no `cursor-agent`, so it throws "Cursor is not installed" (stack: `cursor-cli/index.ts:28`, `engines.ts:74`, `tools.ts:435`). The tests meant to hit the attended-only gate and the engine choice never get there.

- `a Bot with no coding engine set stays on Claude Code, here and away; pickEngine reads the Bot...`
- `attended-only: a routine / heartbeat / agent turn cannot start a Cursor session through the Bot's code start` (3 names)
- File: `claude-code/remoteengine.test.ts` lines 405 to 440.
- Fix plan: use the existing seam `BOATHOUSE_CURSOR_BIN` (`cursor-cli/cli.ts` `TEST_BIN`), pointing at the repo's own `cursor-cli/fakecursor.mjs`, set in a `before` and deleted in an `after` in that file. No product change. Probe: run with the variable set (run 5).
- The real CLI is never run: `fakecursor.mjs` is the in-repo stand-in. Never reads `~/.local/bin/cursor-agent` or any Cursor login.

### Stale test (1 name)

`pdf and docx first page via Quick Look (macOS only)` (files/thumb.test.ts:164). The loop includes `book.xlsx` and expects `image/png`.
- Decision: commit a35b0d12a "Canvas polish - readable Word/Excel thumbs" made `renderThumb` draw spreadsheets as an SVG grid (`thumb.ts:108`, `sheetSvg`). The test at line 125 ("a spreadsheet thumbnail is a grid...") already asserts this. pdf and docx still pass through Quick Look.
- Fix plan: remove `book.xlsx` from the Quick Look loop and say why in a comment citing a35b0d12a. Not a deleted test: the xlsx case is covered by the grid test at line 125. Keep the `skip: process.platform !== 'darwin'` (a precise platform condition, with its reason in the title).

## Findings table

| name group | status | classification | fix |
|---|---|---|---|
| 24 names above | already passing | fixed by build or by kept WIP edits | none; update names file for the renamed budget test |
| providers / status / 2 steer | confirmed flaky | load | wait ceilings, as above |
| 4 Cursor names | confirmed | environment (no cursor-agent) | `BOATHOUSE_CURSOR_BIN` -> fakecursor.mjs |
| thumb xlsx | confirmed | stale test | drop xlsx from the Quick Look loop, cite a35b0d12a |
| remoteengine force-push text | not owned | build's wording wins | none |
| delegate "audit 1128", handoff and remoteshell file timeouts in run 1 | not owned | load | pass alone in run 4 |

Refuted: none. No product bug found among the 36.

## Tests planned

- Each fix is a test change, so the "fails without the fix" proof is the failing run before: Cursor four fail at origin/build tree with "Cursor is not installed" (runs 1 and 4); thumb xlsx fails with `image/svg+xml` != `image/png` (runs 1 and 4); the flakes are proved by running the changed files in 4 parallel copies (artificial load) before and after.
- After the fixes: the owned files sequentially, then the server unit suite through heavy.sh with `--test-timeout=120000` and compare failure names against origin/build, then `pnpm -C packages/server exec tsc --noEmit` and `pnpm test:scoped --no-e2e`.

## Risks

- Raising a shared `waitFor` default touches `testutil.ts`, used by many tests. It is a ceiling only; a test that expects a timeout (none found by search of `'waitFor timed out'`) would be slower. Mitigation: add an optional per-call argument and pass the larger value only from the claude-plan fake-CLI tests, if the shared change shows any ripple.
- `BOATHOUSE_CURSOR_BIN` is process-wide; unset it in `after` so later files in the same process (tsx runs files in parallel processes, but check) do not see it.
- The remaining machine-load sensitivity of the unowned `delegate.test.ts` "audit 1128" is out of scope; reported for BG-SV2/SV3 owners.

## Owner calls

None.

## Round 1

Commit 5902d0765 on fix/bg-server-engines-cli.

Changes (test-only, no product change):
- `claude-code/remoteengine.test.ts`: `withFakeCursor()` sets `BOATHOUSE_CURSOR_BIN` to the in-repo `cursor-cli/fakecursor.mjs` and `BOATHOUSE_CURSOR_HOME` to a temp dir for the 4 Cursor tests only, and restores both afterwards (scoped per test, not file-wide, so other tests are unaffected).
- `files/thumb.test.ts`: `book.xlsx` removed from the Quick Look loop; comment cites a35b0d12a (xlsx is an SVG grid, covered by the grid test).
- `testutil.ts`: `waitFor` default ceiling 5 s to 20 s (a ceiling; passing waits return at once). Decision: shared default kept, because no test relies on a 5 s timeout.
- `claude-plan/status.test.ts`: settle loop ceiling 5 s to 20 s. The fixed 400 ms settle sleep is kept (it lets the background refresh finish after its log line); the spec idea of removing it was dropped as it needs no change to pass and removing it would add risk.
- The 24 already-passing names needed no change.

Proof: with the parent versions of remoteengine.test.ts and thumb.test.ts (git checkout 5902d0765~1), 5 tests fail (the 4 Cursor tests and the Quick Look test); with the fix, all 59 tests in the 5 owned files pass (remoteengine, thumb, status, steer, providers). Tree restored afterwards. The load-flake fixes (waitFor ceilings) are not provable by a deterministic failing test; they were observed flaking at load 200-400 in run 1 and pass sequentially now.

Verification: server `tsc --noEmit` clean. `pnpm test:scoped --no-e2e` ran 91 tests; the one failure was status.test.ts "13. status: an unreadable auth check..." (the fixed 400 ms settle was too short under load, state still signed_in). Fixed in a second commit: the final assertion now polls claudeStatus (50 ms steps, 20 s ceiling) until it flips to signed_out. status.test.ts then passes 7 of 7.

Left: the names file `bg-sv1.names` still has the old "15 optional parameters" title; the test is now "16" (owner of the names file should update). Unowned load sensitivity of delegate.test.ts "audit 1128" stays out of scope.

Owner calls: none.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
