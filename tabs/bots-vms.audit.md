# Bots, VMs, sandbox, host desktop control audit (bots-vms)

Runtime: a Bot's computer is a Docker-compatible container (Docker Desktop, OrbStack or Colima, via the docker CLI) or an Apple `container` VM (one lightweight VM per Bot, macOS 26 arm64), image boathouse-box-display:2 built locally from packages/server/docker/box-display, fallback node:20-bookworm. Container is created lazily on the first box tool call (docker.ts start0). A second, separate "Bot computer" (plugins/botcomputer) is a host folder run via bubblewrap on Linux and policy-only on macOS. python_run/deck use sandbox-exec (macOS) or bwrap (Linux).

Findings: see the structured output (ids bots-vms-01 ... bots-vms-17). Key ones:
01 fallback box never upgraded in-process, error text sends owner to reset (data loss)
02 botcomputer host/exec ownerEnv:true disables sandbox for a linked origin
03 Xvfb -ac + passwordless VNC lets box shell drive the browser, bypassing computer-tool gates
04 stop-all POST failure swallowed in desktop control.ts
05 Tabs quit leaves boxes and the VM running
06 sandbox/runtime.ts finds python3/node/npm only on process PATH (packaged app has none of Homebrew)
07 no per-Bot lock around snapshot/restore/update/reset vs exec
08 docker CLI calls without kill timeouts (adopt, volumeFor, resolveImage, top, inspect in status)
09 vault secret echoed on screen by box_shell show:true
10 memory pref not applied to existing container
11 colima start default 2 GB VM versus 2 GB boxes and cap sizing
12 abort of box exec only kills the docker client; python_run ignores abort
13 snap volumes and failed delete leave orphan disk
14 botcomputer macOS policy-only isolation while GUIDE says nothing outside is reachable
15 no disk quota for container boxes
16 first-run image pull killed at 120 s
17 misc: screenshot temp file race, list ~ path, browser ensure single-flight, host stop proc not scoped to key, SIGKILL skipped when leader dead
