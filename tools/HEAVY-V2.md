# heavy.sh v2 (2026-12-20)

## What changed
- Slot cap now comes from `$DIR/max` (re-read every pass of the wait loop), else `HEAVY_SLOTS` (default 2).
- slot1 is always admitted when free. Slots 2..cap also need a memory gate: pressure level 1, free memory % at or above the threshold, and `HEAVY_STAGGER` seconds since the last admission (`$DIR/last`).
- Admission to slots 2..cap runs under a lock directory `$DIR/admit` (holds a pid; reclaimed when its owner is dead). Without it, two waiters woke in the same pass and both passed the stagger check (found by test 4b).
- One stderr line says why a job waits (cap reached, memory free X% below Y%, pressure not normal, stagger, low priority), printed only when the reason changes.
- Dead-slot reclaim uses an atomic rename, so two waiters cannot both reclaim one slot.
- The job now runs in the background with `wait`, so a TERM or INT to heavy.sh kills the job and releases the slot at once (v1 held the slot until the job ended).
- `sh heavy.sh --status` prints the cap, each busy slot (pid, elapsed, first 100 characters of its command), waiting jobs, and memory free %, pressure and threshold. It changes nothing.
- Slots are still `$DIR/slotN` directories with a pid file, and wait files are unchanged, so v1 and v2 share a folder safely (mkdir is atomic for both). v1 ignores `max`, `minfree` and the gate.

## Settings
| Setting | Default |
| --- | --- |
| `HEAVY_DIR` | `.heavy` next to the script |
| `$DIR/max` (positive integer, wins) | absent |
| `HEAVY_SLOTS` | 2 |
| `$DIR/minfree` (wins) | absent |
| `HEAVY_MIN_FREE_PCT` | 35 |
| `HEAVY_STAGGER` (seconds) | 30 |
| `HEAVY_LOW=1` | off |
| `HEAVY_VITEST_WORKERS` | 3 |
| `HEAVY_POLL` (seconds between passes) | 5 |
| `HEAVY_FAKE_FREE_PCT`, `HEAVY_FAKE_PRESSURE` (tests only) | unset |

## Vitest finding
- P/app has no vitest. Its `node_modules/.pnpm` holds none, `pnpm-lock.yaml` has no vitest entry, and no package.json lists it.
- The only vitest on disk is in an npx cache, `/Users/natejly/.npm/_npx/69c381f8ad94b576/node_modules/vitest`, version 5.1.2. Its dist reads `VITEST_MAX_WORKERS` (index.6pLw0FLK.js line 9163) and neither `VITEST_MAX_THREADS` nor `VITEST_MAX_FORKS`.
- So v2 exports `VITEST_MAX_WORKERS` (only when unset), set to `HEAVY_VITEST_WORKERS`. It is harmless for runners that ignore it, which includes any test run that uses node --test.

## Tests
`sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/test/heavy-v2.test.sh` (set `HEAVY_SH` to test another copy). It uses temp `HEAVY_DIR` folders and sleep jobs. Result: passed 32, failed 0.
- Covered: max file vs `HEAVY_SLOTS`, re-reading max while jobs wait, fake free 20 vs 80, the minfree file, pressure 2, stagger over time, dead slot reclaim, `HEAVY_LOW`, v1 (copy of the old script) mixed with v2 jobs (never over 3 slots, no pid in two slots), vitest variable (default, override, preset), slot release on normal exit and TERM, exit status, and `--status` fields.
- The first run failed on stagger (test 4b), which led to the admit lock. A test-script bug (variable assignments leaking out of function calls) was fixed too.

## Swap
- Old inode: 395883925. New inode: 423253369. Done with `mv -f heavy.sh.new heavy.sh`.
- `.heavy/max` holds 6 and `.heavy/minfree` holds 35.
- Limit: v1 jobs already running or waiting keep their own cap of 3 and ignore the gate, until they exit.

## `--status` after the swap
```
cap: 6
slot1: pid 42496 elapsed 01:49 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm --filter @boathouse/server t
slot2: pid 66528 elapsed 06:21 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm -C packages/desktop typechec
slot3: pid 59153 elapsed 01:14 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm -C packages/server exec tsx 
waiting: 10
memory free: 57%  pressure level: 1  threshold: 35%
```
