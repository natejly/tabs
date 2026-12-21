# P73 Host pressure, background profiles and diagnostics (full pass)

## Built
- remote-devices-23, automation-28, threads-projects-64: host pressure.
  - Server: `plugins/health/host.ts` measures memory (macOS level / free %), disk (existing warn and backup floors), CPU load per core and, on Linux, I/O stall; names "Low on memory", "Almost out of disk space", "Machine overloaded", "Disk I/O waits". `GET /api/health/pressure` returns this computer measured now plus every other computer from its daemon's last poll (daemon `load.ts` sends memory, disk, load and per-agent memory/CPU with each poll; the server drops reports older than 90 s). Heaviest coding sessions are ranked by memory of their process tree. `POST /api/health/pressure/force-stop` (owner only) ends the session the usual way then SIGKILLs what is left of its tree (pid and command re-checked).
  - Sidebar notice (`HostPressureNotice`): one card per computer in trouble, heaviest sessions with Force stop (confirm), Hide until it clears / for an hour / until tomorrow (per computer and per set of troubles), and "start new sessions on <computer>" for computers with room. Coding session rows get a warning icon when heavy. Details panel gets a Machine load row.
  - Agents read the same load: the `code` start result adds a note when the computer is struggling and names computers with room.
- automation-29: background activity profiles. The existing Power profile (Balanced / Performance / Battery saver) and the lock and Low Power switches now also gate and scale git fetches, pull request polling, PR watches and coding-engine CLI checks (`plugins/health/background.ts`): Performance polls 2x as often, Battery saver 3x less and pauses on battery; visibility leases (45 s, renewed by the open coding session tab) mean Battery saver fetches only for sessions someone is looking at. New setting `providerCheckMinutes` (default 2) on General.
- settings-misc-43: Diagnostics (Dev mode, Settings > Server and logs): live child-process tree with CPU, memory, command, PID, Interrupt (SIGINT) and Kill (SIGKILL) with confirmation (only the server's own descendants can be signalled); process history for 5 min / 15 min / 1 h (CPU and memory, sampled every 30 s); failure summary (latest and most common, with Copy); Open logs folder.

## Left out
- remote-devices-23 and threads-projects-64, "Move a heavy thread to another machine": reason 5, a running session is bound to a worktree on its computer's disk and no cross-computer worktree transfer exists (move.ts only hands a session to a Tabs server that already owns the folder; handoff.ts is machine-blind). Building it blind risks losing uncommitted work. Not spiked. Substitute built: "start new sessions on <computer>".
- remote-devices-23, "Disk I/O waits" on macOS: reason 2, macOS has no pressure-stall API (Linux reads /proc/pressure/io); workaround tried: none found.
- settings-misc-43, trace-file diagnostics (span counts, `t3 trace summary`): Tabs writes no trace or span files; the failure summary from the error log is the equivalent.

## Settings added
- `providerCheckMinutes` 1|2|5|10|30, default 2 (General, "Check coding engines every").
- Registry rows: general.provider-check, diagnostics.processes / history / failures / logs (Dev mode).

## QA later
- Sidebar notice on a real low-memory or low-disk Mac; Force stop on a real session; Hide durations.
- A remote computer's daemon poll carrying `load` (needs the new daemon); heaviest list for a remote session.
- Battery saver on battery: fetches/PR polls pause, resume on mains; lock and Low Power switches.
- Diagnostics page: Interrupt/Kill a child, history chart, Open logs folder in packaged app.
- Note: supervised daemon spawns are not tracked by pid, so their per-agent memory is not reported.
