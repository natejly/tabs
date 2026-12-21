# Agent desktops: one isolated screen per Bot, watch live, take over, hand back

Status: design, 2026-10-21. Branch `agent-desktops` off `build`. Builds on the live-view work that is already merged into `build` (`2026-10-22-live-view-design.md`, "As built (b3/liveview)") and the `computer` plugin (`packages/server/src/plugins/computer`). Size: small for milestone 1 (about 8 files, under 300 lines with tests); the later milestones are sized below.

## What already exists on `build` (surveyed)

The `computer` plugin's `sandbox:docker` provider already gives every Bot its own desktop:

- **One container per Bot** (`boathouse-box-<agentId>`), its own home volume and its own browser-profile volume. Built from the local `boathouse-box-display:4` image: Xvfb at 1280x800, openbox, Chromium, x11vnc bound to loopback inside the container. No published ports, no env passthrough, hardened flags, `--memory 2g --cpus 2 --shm-size 512m`, 512-pid limit. The Bot's commands run as the unprivileged `box` user; the browser profile belongs to `chrome` and is unreadable to the Bot.
- **Live stream**: `GET /api/agents/:id/display/ws` is a `ws` upgrade handled by the plugin (`display.ts`): token in the `bearer.<token>` subprotocol (a `?token=` is refused), origin check, max 2 viewers per Bot, raw RFB over `docker exec socat` to port 5900, server-side `RfbClientFilter` that drops key, pointer and clipboard messages unless the owner holds control. The renderer uses noVNC (`ScreenCard.tsx`, logic in `lib/screen.ts`).
- **Takeover**: `POST /display/control {on}` flips `Control` (`control.ts`). While on, and for a 10 s grace after, both the `computer` tool and `box_shell` refuse with "the owner is controlling the screen" (`tool.ts`, `tools.ts`), and the tool re-checks control right before acting. The last viewer window closing hands control back. The next turn gets a context line telling the Bot to take a fresh screenshot.
- **Audit**: `display_control {on, reason?}` on every takeover and handback (explicit, viewer-closed), `display_view` open and close, `computer_action` with `auditRedact` so typed text is logged as a length only.
- **Isolation from the Mac**: no host mounts except what plugins ask for (`boxMounts`: the Bot's own `~/files` folder from the `files` plugin), no credentials; Chrome logins reach the box only through the explicit Chrome-import flow over CDP.
- **Reset per desktop**: `POST /api/agents/:id/box/reset` removes the container and both volumes.
- **Idle stop**: a box with no activity for 15 minutes is stopped. The timer lives in the server process.

## Gaps against the requirements

Observed on this Mac: three boxes have been "Up 16 hours" after a server restart, because the idle timers are in-process and there is no cap. Docker Desktop here has 8 GB, so a fourth 2 GB box would push it to the edge.

1. **No Stop per desktop.** Only Reset (destructive) and the idle timer.
2. **No global resource cap.** Every Bot can hold a 2 GB box at once.
3. **Reset is not audited.** Takeover is; stop and reset should be too.
4. **Takeover is a switch plus a confirm**, and the "who is in control" signal is a small chip that only appears while the owner holds it. The watching state says nothing.

## Milestone 1 (this branch): one desktop streamed with takeover, meeting the requirements

Server (`plugins/computer`, `slots.ts`, `config.ts`):

- `Sandbox.stop?(agentId)`: `docker stop`, clears the idle timer. The Docker provider implements it. Fakes get a no-op.
- `POST /api/agents/:id/box/stop`: closes that Bot's viewers, releases control if held (audited as `display_control {on:false, reason:'stopped'}`), stops the box, audits `box_stop`. `box/reset` now audits `box_reset`.
- **Cap on running desktops.** `createDockerBox` takes `maxRunning`. Before a box is started or created, the provider counts running `boathouse-box-*` containers (`docker ps --filter label=boathouse.clone=1`). At the cap it stops the box that was touched longest ago and has nothing in flight (a box from a previous server process counts as oldest; a box with a running command is never stopped), then proceeds. If nothing can be evicted the start fails with "N desktops are running (limit N). Stop one from its Computer tab." The default is `clamp(floor(docker MemTotal / 2.5 GiB), 1, 6)` (3 on this Mac), overridable with `BOATHOUSE_MAX_BOXES`.

Desktop (`ScreenCard.tsx`, `lib/screen.ts`, `RightPane.tsx`, `api.ts`):

- A **Stop** button next to Reset in the Computer tab (enabled only while the box is running).
- Takeover becomes **one button**: "Take control" when watching, "Hand back" when holding. The once-per-session confirm stays.
- A **control bar** above the screen always says who has it: "You're in control. <Bot> is paused." (accent) or "<Bot> is in control. You're watching." The frame border stays accent-colored while the owner holds control; the "Bot is working" pulse chip stays.

Tests: `docker.test.ts` (stop; cap evicts the longest-idle box, never a busy one; refuses when nothing can go), `computer.test.ts` (stop route, audit rows for stop and reset), `screen.test.ts` (control-bar text per state). Typecheck both packages.

## Later milestones

2. **Desktops overview** (medium): a page with every running Bot's screen as a tile (thumbnail from `/display/screenshot` every few seconds, click to open the Computer tab), with the global count against the cap and Stop on each tile.
3. **Boot reaper and durable idle** (small): on server start, stop boxes nothing is using, so a restart does not leave desktops up for 16 hours. Persist last-activity so the idle rule survives restarts.
4. **Shell-level pause** (small): the Bot can still reach the X server through `box_shell` (`xdotool`) while refused by the `computer` tool. Pause the shell too by holding the box's exec during control, not only refusing new calls.
5. **Explicit grants** (medium): a per-Bot checklist of what the desktop may touch (the files folder mount, imported Chrome logins), shown on the Computer tab, so every host-side grant is visible and revocable there.
6. **Per-desktop memory setting** (small): a Settings field for memory and CPU per box, used both for `docker run` and the cap.
