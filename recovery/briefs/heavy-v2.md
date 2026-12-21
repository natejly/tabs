# Brief: heavy.sh v2, which admits jobs by free memory (2026-12-20)

Read RULES.md (in this folder) first, and follow it exactly.

- **P** = /Users/natejly/Desktop/personal-agent.
- **The tool** is P/audit-1219/tools/heavy.sh. Every agent wraps its heavy commands (typecheck, build, tests, Electron) in it.

## Why

The owner wants the work run as parallel as RAM allows. Today heavy.sh admits jobs up to a fixed slot count, HEAVY_SLOTS (agents pass 3, or 2 for Electron). It ignores memory.

This Mac has 16 GB and 10 cores. Three test runs at once took the load average to 137 and used about 2 GB of swap. Each vitest run starts about one worker per core.

Version 2 should do two things:
- admit more jobs when memory is free and fewer when it is tight;
- start fewer workers per test run, so more runs fit at once.

## What v2 must do

1. **Same interface.**
   - Usage stays `HEAVY_SLOTS=N [HEAVY_LOW=1] sh heavy.sh <cmd...>`, and HEAVY_DIR still overrides the state folder.
   - Slots stay as they are: directories $DIR/slotN, each holding a pid file. The HEAVY_LOW wait files stay too.
   - A v1 process and a v2 process must be able to share the same $DIR at the same time without ever holding the same slot.
2. **Cap.**
   - If $DIR/max holds a positive integer, it is the slot cap for every job, replacing HEAVY_SLOTS.
   - Otherwise the cap is HEAVY_SLOTS, default 2.
   - Re-read the file on every pass of the wait loop, so the cap can change while jobs wait.
3. **Memory gate.**
   - slot1 is always admitted when it is free, so work never stalls.
   - Any other slot is taken only when all three of these hold:
     - `sysctl -n kern.memorystatus_vm_pressure_level` is 1 (normal);
     - `sysctl -n kern.memorystatus_level`, the kernel's free-memory percent, is at least the threshold. The threshold is the integer in $DIR/minfree, else HEAVY_MIN_FREE_PCT, else 35;
     - at least HEAVY_STAGGER seconds (default 30) have passed since the last admission by any v2 process, so a new job's memory shows up before the next one is admitted. Keep the time in $DIR/last as epoch seconds.
   - For tests only, HEAVY_FAKE_FREE_PCT and HEAVY_FAKE_PRESSURE replace the two sysctl readings.
4. **Say why it waits.** While waiting, print one line to stderr giving the reason: cap reached, memory free X% below Y%, pressure not normal, or stagger. Print it only when the reason changes, not on every pass.
5. **Fewer vitest workers.**
   - Before running the command, export VITEST_MAX_THREADS and VITEST_MAX_FORKS, each set to HEAVY_VITEST_WORKERS (default 3), but only where they are unset.
   - First confirm that the vitest version in P/app reads these variables. Find it under P/app/node_modules/.pnpm/vitest@*/node_modules/vitest, read its package.json version, and grep its dist for the variable names.
   - If that version reads a different variable for the same purpose, use that one. If it reads none, leave this step out and say so in the report.
6. **Status.** `sh heavy.sh --status` prints:
   - the cap;
   - each busy slot, with its pid, elapsed time and the first 100 characters of its command;
   - the number of waiting jobs;
   - memory free %, the pressure level and the threshold.

   It changes nothing.
7. **Keep:**
   - POSIX sh for macOS /bin/sh; `sh -n` must pass;
   - `nice -n 10`;
   - the EXIT, INT and TERM traps that release the slot.
8. Keep the script short and readable, with a header comment that lists every setting.

## Replacing the live file safely (critical)

- **Never edit heavy.sh in place,** with Edit, Write or anything else. Running shells read heavy.sh from disk as they execute, so an in-place edit can make a job that is already running execute fragments of the new text.
- **Write the new version to a new file.** Use the Write tool to create P/audit-1219/tools/heavy.sh.new, and test it there.
- **Swap it in with one rename.** When every test passes:
  1. Record `ls -i P/audit-1219/tools/heavy.sh`.
  2. Run `mv -f P/audit-1219/tools/heavy.sh.new P/audit-1219/tools/heavy.sh`. The rename gives heavy.sh a new inode, and running shells keep reading the old one.
  3. Run `ls -i` again and confirm that the inode changed.
- **Keep tests off the live state folder,** P/audit-1219/tools/.heavy: other agents' jobs are using it right now. Every test sets HEAVY_DIR to a fresh mktemp folder under $TMPDIR. Never remove, create or change a live slot or wait file. Kill only processes you started, by PID.
- **After the swap,** use the Write tool to create P/audit-1219/tools/.heavy/max containing 6 and P/audit-1219/tools/.heavy/minfree containing 35. Then run `sh P/audit-1219/tools/heavy.sh --status` and keep its output for the report.

## Tests

Write a test script with the Write tool at P/audit-1219/tools/test/heavy-v2.test.sh. Use `sleep` as the job and a temp HEAVY_DIR. Use a small HEAVY_STAGGER (0 or 1) except in the stagger test. Cover:

1. The cap comes from the max file, and from HEAVY_SLOTS when there is no file.
2. With fake free memory at 20, only one of three jobs runs at a time. At 80, jobs run up to the cap.
3. Fake pressure 2 blocks every slot except slot1.
4. The stagger is respected.
5. A slot whose pid is dead is reclaimed.
6. HEAVY_LOW does not take a slot while a normal job waits.
7. A v1 job and v2 jobs sharing one temp folder never hold the same slot. Run v1 from a temp copy of the current heavy.sh.
8. The child sees VITEST_MAX_THREADS and VITEST_MAX_FORKS, if step 5 applies.
9. The slot is released on normal exit and on TERM.
10. --status prints the fields listed above.

## Report

Write P/audit-1219/tools/HEAVY-V2.md with the Write tool. Cover:
- what changed;
- every setting and its default;
- the vitest finding (version, the variable read, and whether it is used);
- the test results;
- the old and new inode numbers;
- the --status output after the swap.

Return a summary of under 120 words.

## Independent verification (for the verifier agent only)

You did not write v2. Check it, and change nothing in the live state folder.

1. `sh -n` passes on the live heavy.sh. Read it in full against "What v2 must do" above and list any requirement that is missing or wrong.
2. The inode in the report changed, and the live file's inode equals the new number.
3. Write your own short test script with the Write tool under $TMPDIR. Use a temp HEAVY_DIR. Cover the memory gate at fake 20 and at fake 80, pressure 2, the max file, and the slot being released after TERM. Run it.
4. The live .heavy/max holds 6 and .heavy/minfree holds 35, and `heavy.sh --status` works.
5. Look for any way v2 could stall every job, for example never admitting slot1, a gate that is never true, or an unbounded loop that skips the sleep. Also look for any way it could let two jobs hold one slot.

Return "pass" or "changes", with one item per problem.
