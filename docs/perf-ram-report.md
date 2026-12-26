# Boathouse RAM / performance report (2026-10-25)

Machine: 16 GB M2 Pro MacBook Pro, macOS 26.6.2. Boathouse 1 packaged in /Applications. Measured without restarting the app.

## What crashed the Mac

The 11:27 crash was a kernel **watchdog panic** (`no checkins from watchdogd in 91 seconds`). The 13:48 reboot was a forced power-off (`btn_rst,finger_reset force_off`), with no report. The panic log records every process's resident memory at the moment of the panic:

| Group at panic (11:27) | RSS | Processes |
|---|---:|---:|
| `com.apple.Virtualization` VMs | **13.6 GB** | 5 (7116, 2185, 2176, 1493, 637 MB) |
| `node` (mostly MCP servers of Claude Code sessions: ~4 per session, ~500 MB together) | 10.6 GB | 71 |
| Claude Code CLI (`2.1.306`) | 8.1 GB | 38 |
| Chrome | 2.9 GB | 26 |
| Xcode + lldb | 1.5 GB | 2 |
| Cursor | 1.4 GB | 12 |
| Claude.app | 1.3 GB | 15 |
| Boathouse.app (old copy of this app, still running) | 1.1 GB | 8 |
| **Boathouse** (all Electron processes) | **0.46 GB** | 6 |

Memory state at the panic: about 14 MB free, 3.3 GB wired, and the compressor holding about 11 GB.

The VMs:
- **7.1 GB is almost certainly Colima.** Its `default` profile is set to 8 GiB with `vmType: vz`. Boathouse's runtime setup starts it with a bare `colima start` when Docker is the selected backend.
- The **four 0.6–2.2 GB VMs match the four `boathouse-box-*` Apple containers.** Each is created with `--memory 2g`, and today they all sit in the stopped state.

Contributing factor: **the disk is 97% full, with 14 GB free.** macOS creates swap files on demand, and `vm.swapusage` shows 0 MB of swap. So once RAM and the compressor fill up, there is nowhere left to page to, and the watchdog panic follows. Measured disk use:
- `app/.claude/worktrees`: 46 worktrees, **64 GB**
- Apple container data: **17 GB**
- Colima disk: **8 GB**

## Boathouse itself (10-minute RSS sample, 30 s interval, normal idle use)

| Process | RSS first → last (max) | Avg CPU |
|---|---|---:|
| Main (`Boathouse`) | 128 → 73 (132) MB | 0.0% |
| Renderer | 123 → 84 (124) MB | **8.3%** |
| GPU | 58 → 45 (58) MB | **6.7%** |
| Server utility (node) | 71 → 54 (77) MB | 0.2% |
| Second node utility | 56 → 39 (58) MB | 0.0% |
| Network utility | 32 → 26 (33) MB | 0.0% |
| boathouse-notch | 31 → 27 (32) MB | 1.3% |
| boathouse-ptt | 5 MB | 0.0% |
| **Total** | **~470 MB peak** | ~16% |

- **No growth over the window.** The drop from first to last sample comes from macOS compressing pages as the system came under pressure from other processes. It is not the app freeing memory.
- **No box VMs, whisper, or llama processes were running** during the sample.
- **Boathouse.app** (the pre-rename build) was running alongside: about 700 MB and 3–11% CPU.

**Heap snapshot of the server: not taken.**
- The packaged server runs as an Electron utility process and exposes no inspector or heap endpoint.
- Sending `SIGUSR1` to enable the inspector would *terminate* a process that has no handler installed for it, which breaks the no-restart rule.
- At 54–77 MB RSS, the server is not where the memory goes.

## Leak / hot-spot audit

| Area | Finding | Status |
|---|---|---|
| Box VMs | Idle auto-stop was removed on Oct 25 00:36 (94891da6), hours before the crash, so every started box ran until quit. | **Fixed**: idle stop after 30 min, safe for live CLIs and viewers |
| Box cap | With Apple containers, `info` returns host RAM, so the cap was `floor(16 GB / 2.5 GB) = 6` boxes × 2 GB. Each box is its own VM, so that is 12 GB of guests on a 16 GB Mac. | **Fixed**: Apple backend budgets 40% of RAM (16 GB → 2 boxes; 32 GB → 5). Docker keeps the old formula against its own VM size. |
| Box eviction | A display box always runs Xvfb/openbox/tint2/x11vnc, so `running()` was always true and LRU eviction never stopped one. | **Fixed**: the screen daemons and the screen user's Chromium don't count as work |
| llama-server (embeddings, decisions classifier, meeting quick-check) and the warm whisper server | Started lazily, then stayed resident forever (hundreds of MB to over 1 GB each). | **Fixed**: stopped after 10 min with no request, restarted lazily on next use |
| Terminal scrollback (`claude-code/term.ts`) | 512 KB cap per session, but buffers of ended sessions were never dropped. | **Fixed**: ended sessions are pruned past 20 buffers |
| Renderer idle CPU (8%, plus 7% GPU) | 52 `infinite` CSS animations, many on idle avatars (blink, rock, breathe, waves). They kept animating when the window was in the background. | **Fixed**: all animations pause while the window is unfocused; `prefers-reduced-motion` stops idle avatar loops |
| Long transcripts | No virtualization: older pages (100 entries each) append forever. | **Mitigated**: `content-visibility: auto` on older rows, so off-screen rows skip layout and paint |
| Chat cache (`chatCache.ts`) | LRU, 10 chats | OK |
| xterm scrollback | 5000 lines; renderer term queue capped | OK |
| Screen stream / RFB | Streams through a `socat` pipe with no frame buffering on the server | OK |
| Polling intervals | 53 `setInterval`s, all cleared on unmount or unref'd; none hot at idle (server CPU 0.2%) | OK |
| Models at startup | None: whisper and llama start on first use | OK |

## Ranked fixes

These are ordered by RAM freed on this machine.

1. **Box VMs** (up to 12 GB): the idle stop, the RAM-sized cap, and working eviction. *Done in this PR.*
2. **Claude Code sessions outside the app** (about 19 GB at the panic): every session spawns `npx rea-agents mcp` and `npx task-master-ai`, roughly 400–600 MB each. Disable those MCP servers globally, or limit them to the projects that use them, and cap the number of parallel background jobs. *Owner action.*
3. **Colima's 8 GB profile** (7.1 GB): if Apple containers are the backend, run `colima stop`, or reduce the profile with `colima start --memory 4`. Boathouse should not start Colima unless Docker is the selected backend. *Owner action; worth a follow-up so `startRuntime` passes `--memory`.*
4. **Disk space** (makes swap possible again): prune merged worktrees with `pnpm wt:prune` (a dry run; it keeps locked worktrees, which are the app's session folders, and branches that never had a commit). Never `git worktree remove --force` or unlock a locked one: it holds a session's uncommitted work and delete the stopped Apple box containers that are no longer needed (`container rm`). *Owner action.*
5. **Quit Boathouse.app** (0.7–1.1 GB): it is the old build, still running in parallel. *Owner action.*
6. **Model servers idle stop** (0.3–1.5 GB when voice or RAG were used). *Done.*
7. **Renderer idle CPU** (8% renderer, 7% GPU): pause animations when the window is unfocused. *Done.*
8. **Long-transcript rendering** (`content-visibility`) and **term buffer pruning**: small wins. *Done.*

## Not verified

- No Electron run or app rebuild was done, per the instructions.
- **Content-visibility needs a visual check.** It applies paint containment, so hover toolbars or reaction chips that hang outside a row could be clipped.
- **Idle stop and the cap have not run against real containers.** They are covered only by unit tests with a fake CLI.
