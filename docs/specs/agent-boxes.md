# Agent boxes: each Bot gets its own computer for Claude Code and QA

Status: spec, 2026-10-27, revision 3 (red-team pass in §15; box-by-default placement rule in §3A). Branch `spec/agent-boxes` off `build` at `a8576dce`. No code in this branch.

Paths are relative to `packages/server/src/` unless they start with `packages/`, `docs/` or `ios/`. Line numbers are anchors read on `a8576dce`. Anything not checked against code or a live system is marked **UNVERIFIED**, and Phase 0 (§13) exists to settle those items.

## 1. Summary

Every Bot already has a Linux box: the `computer` plugin's `sandbox` slot, backed by Docker or Apple `container`, with a desktop, Chromium, a live view, snapshots and Update/Reset. Claude Code does **not** run there. It runs on the owner's Mac, in a git worktree of a host repo, with the owner's `claude` login, host git credentials and host `gh` auth (`plugins/claude-code/runner.ts`, `git.ts`, `merge.ts`).

**The rule is box by default, Mac only by exception (§3A).** Shell, file writes, Claude Code, browser tests, the iOS simulator and QA run in the Bot's box by default. Three things run off the box:

- The owner's real Chrome and its logins, reached through the Boathouse extension. This is the Mac exception.
- API connectors such as Gmail and Calendar. These run on the server and need no sandbox.
- Anything that has to touch the owner's actual files or apps. This is the Mac exception, and it runs only with approval.

A box failure never falls back to the Mac silently.

This spec moves Claude Code sessions, and the QA they run, into the Bot's box. It also makes the placement rule something the harness enforces, not just a prompt hint. The parts:

1. **A `BoxProvider`.** This is the existing `Sandbox` interface (`slots.ts:47-87`) with two small additions, not a new parallel abstraction. Providers:
   - Apple `container`, the local default on macOS 26 (already built);
   - Docker as a fallback, which also covers Lima by pointing Docker at Lima's socket;
   - a cloud provider (E2B first);
   - a separate `mac-sandbox` slot backed by Tart, for iOS QA.
2. **Two small in-box daemons.**
   - `boxsup` is a root-started, tiny supervisor. It holds each Claude Code pty and drops the child to uid `box`.
   - `boxd` (uid `boxd`) relays hooks, events, terminal bytes and API traffic to the server over the provider's exec stdio.

   The box never listens on a host-reachable port and never dials the server.
3. **Claude Code in the box keeps today's approval flow.** The PreToolUse hook goes through `boxd` to the server's existing `hookDecision` (`plugins/claude-code/policy.ts:253`), which applies the rules first, sends gray cases to the low-model judge and everything else to the owner. A deny is final. A root-owned managed-settings file pins the permission floor, and bypass mode is refused in three places.
4. **Credentials stay out of the box user's reach.** `boxd` adds the API credential in an in-box auth proxy. In Phase 1 git leaves the box as a bundle. In Phase 2 a server-side push proxy pushes only to `bot/*` branches.
5. **QA for box branches runs in the box.** Code written in the box is never executed on the Mac unless the owner explicitly confirms it.
6. **A Box panel**, which grows the existing Computer tab: state, resources, sessions, terminal, screen and snapshots.

Phase 1 is one local Apple-container box per Bot running one Claude Code session end to end:

- started from chat;
- hooks judged by Boathouse;
- watchable in the Terminal tab;
- survives a server restart;
- QA'd in the box;
- its branch merged into the host repo through the existing owner-clicked flow.

## 2. Goals and non-goals

Goals:

- **G1 Isolation.** A session a Bot starts can run `rm -rf ~`, `curl | sh` or a broken migration without touching the owner's Mac, keychain or other repos. Code it writes is not executed on the Mac without an explicit owner confirmation.
- **G2 QA in the box.** A session can run the repo's tests in the box:
  - a headless Electron app under Xvfb;
  - Playwright against the box's Chromium;
  - the iOS simulator, on a Mac box.
- **G3 Same safety contract.** Same policy rules, low-model judge, escalation and audit. Nothing becomes more permissive because it moved.
- **G4 Survives.** A box session survives a server restart, app quit and Mac sleep. The server reattaches to it. Today the session is marked "Server restarted; Resume continues it" instead.
- **G5 Pluggable.** A Bot moves between a local VM, a cloud VM and a Mac VM by changing one setting.
- **G6 Box by default, Mac by exception.** Every tool has one declared place to run (§3A). Anything that runs code or writes files goes in the box unless it must touch the owner's real files, apps or Chrome. A Mac exception always goes through an approval card, or a grant the owner gave in that chat. The model cannot route around this, and nothing falls back to the Mac on its own.

Non-goals:

- Running the Bot's chat loop in the box.
- Codex and Cursor in the box. Phase 5 leaves room for them, but nothing is specified here.
- Multi-tenant hosting.
- Moving `box_shell`, the `computer` tool or the live view off provider `exec` before Phase 5.

## 3. What exists today (surveyed on `a8576dce`)

| Piece | Where | Relevance |
|---|---|---|
| `Sandbox`: `exec`, `readFile`/`writeFile` (text), `spawn` (piped stdio, no user option), `copyOut` (binary out, 100 MB cap), `snapshot`/`restore`/`update`, `stats`, `stop`, `adoptRunning`, `pipe` (RFB/CDP) | `slots.ts:20-87` | This is the BoxProvider. |
| Providers `docker` and `apple-container`. `ComputerBackend` rewrites docker argv for `container`; `exec -u root` already works on Apple. | `plugins/computer/index.ts:66-69`, `backend.ts:14-26`, `:166-213` | The local providers already exist. |
| Lifecycle: lazy `ensure()`, root provision + chown, image-ID recheck, idle stop at 30 min, cap `min(6, …)` with LRU eviction, `adoptRunning()` at boot. Idle counts **any** process other than `sleep infinity` and the screen daemons as work. | `plugins/computer/docker.ts:175-480`, `:256` | A permanent in-box daemon would block idle stop (§8.4). |
| Volumes `boathouse-box-<id>` → `/home/box`, `-chrome` → `/home/chrome`. Snapshots are `-snap` volumes. | `docker.ts:32`, `:348`, `:424-501` | Repos and `~/.claude` live in `/home/box`, so snapshots cover them. |
| Users `box` (1100) and `chrome` (1101). No sudo, root is locked. `HARDENING_FLAGS`: `no-new-privileges`, `--cap-drop NET_RAW,SYS_ADMIN`. No `NET_ADMIN`, no env passthrough, **no egress policy**. | `docker/box-display/Dockerfile:35-37`, `docker.ts:128-131` | `no-new-privileges` makes file caps and setuid inert, so privilege drops must start from root. |
| Image `boathouse-box-display:2`: node 20, git, python3, Chromium, Xvfb, x11vnc, socat, util-linux. **No `claude`.** Built by `packages/server/package.json` `box:build` or `plugins/computer/image.ts`. | `docker/box-display/Dockerfile` | The image has to change. |
| CC runner: SDK `query()` or Live pty (`node-pty`, tmux fallback). Hooks are set via `--settings` and their events tailed from `jobs/claude-<id>.hooks.jsonl`. PreToolUse runs `curl` to loopback `/claude-code-hook/<id>` with `x-hook-secret`. The trust-prompt and sign-in watchers read stdout. | `plugins/claude-code/runner.ts:352-560`, `:489-505`, `term.ts:163-201`, `policy.ts:245-274` | The hook path has to cross the VM boundary. |
| Policy: `classify` rules → gray → `llmJudge` (low model, 8 s, may answer only allow or ask) → `permissionDecision`. The only deny rule is `rm` of `/` or home. Path checks are lexical (no realpath), and writes inside the worktree are allowed, including `.claude/`. | `plugins/claude-code/policy.ts:30-260` | Reused with box roots, plus a new `.claude/**` rule (§7.3). |
| Host-only assumptions: `fs.existsSync(cwd)`, `os.homedir()` in `expand(~)`, the macOS `sysctl` memory gate, the host `claude` login, `candidates()` scanning host `~/.claude/projects`, a loopback-only hook route, ambient git credentials for push, and QA run with host env (`merge.ts:106-111`) | `runner.ts:355`, `policy.ts:24-28`, `memory.ts:11`, `candidates.ts:21`, `merge.ts:111`, `:177` | Each one gets a box branch (§10). |
| Recovery: `recoverSessions` marks live sessions idle. `plugins/recovery` journals `claude-code:<id>`, and `ccAlive` checks the host pid, `claude agents --json` and transcript mtime. | `runner.ts:686`, `plugins/recovery/reconcile.ts:45` | Needs a box-aware liveness check. |
| Daemon `/uc/*` dial-out protocol, with a credential minted per machine | `packages/daemon/src/transport.ts:55`, `bridge.ts:55` | Reference pattern only (§6.4). |
| Vault: `{{vault:…}}` is resolved only into `def.run` input, output is scrubbed, and `scrubAll` runs on CC events | `plugins/vault/resolve.ts`, `loop.ts:1265`, `plugins/claude-code/store.ts:64` | Reused for box frames. |
| UI: Computer tab `RightPane.tsx:340-403`, `ScreenCard.tsx`, Settings › Computer `pages/SettingsComputer.tsx`, Coding and Terminal `components/code/BotCoding.tsx`, `CodingTerminals.tsx`, `TermView.tsx` | `packages/desktop/src/renderer/src/` | The Box panel builds on these. |

Live state on the owner's Mac (2026-10-27):

- macOS 26.6.2, 16 GB RAM, 10 cores, **6.6 GB free disk**.
- `container` 1.6.0 at `/opt/homebrew/bin/container`, with three Apple boxes (two running at 2 GB each).
- `limactl` and `docker` installed; `tart` is not.

## 3A. Where tools run: box by default, Mac by exception

### 3A.1 The rule

| Place | What runs there | Why |
|---|---|---|
| **Box**: the Bot's VM, the default | Shell, file writes outside Boathouse's own data, Claude Code, Codex and Cursor (Phase 5), code mode, the Bot's own browser (Chromium in the box), browser and UI tests, the iOS simulator (on a Mac box), repo QA | Code and writes the Bot produces must not land on the owner's machine. |
| **Server**: the Boathouse process, Boathouse data only | Memory, canvas, documents, routines, Library/Bot files (`~/.boathouse/bots/<id>/files`, also mounted in the box at `/home/box/files`), the transcript, notify, meetings data, and web fetch and search (HTTP only, no code execution) | This is Boathouse's own state, not the owner's files. Nothing here runs Bot-written code. |
| **API**: remote services called from the server | Gmail, Calendar, Tasks, Drive, Docs, Sheets, remote MCP servers, model providers | A connector needs no sandbox because there is nothing local to protect. The approval for these is the surface: `writes` for edits, `outbound` for anything that reaches other people. |
| **Mac exception**: the owner's machine and real apps | The owner's real Chrome via the extension (`chrome`), `host_*` (the owner's actual files, shell and apps), Messages (`messages_*`), and a Claude Code session or iOS build on the host only when the owner asks for it | Only these can reach the owner's logins, files and apps. Each one goes through approval (§3A.3). |

Five definitions settle the edge cases:

1. **"The owner's actual files"** means any path outside the data root. The Bot's Files folder and the Library are Boathouse data, so `file_*` stays on the server.
2. **"Must touch"** means the task names the owner's machine, app, Chrome session or a path outside the data root. The owner can also say "on my Mac" (`whereOverride`, `packages/protocol/src/where/where.ts`). Whether a task is "easier on the Mac" does not count.
3. **No box available.** If the runtime is missing, the disk floor is hit or the cap is full, box tools fail with the reason and a link to the Box panel. The Bot may *propose* the Mac exception, and that proposal goes through §3A.3 like any other. Nothing is retried on the Mac on its own.
4. **A Mac exception never runs unattended** (routines, triggers, background workers) without a standing grant the owner made in Settings for that Bot and tool. Today's rules already make an unattended card expire after 10 min (H4) and halt the run on the first denial. Those rules stay.
5. **A subagent never gets a Mac exception.** `host_*` is already `childExcluded`, and the same applies to `chrome`, `messages_*` and host Claude Code.

### 3A.2 Per-tool table

Surface defaults are the ones in `packages/protocol/src/index.ts:11-22` (balanced autonomy). "Card" means `approvals.gate` with an owner card. The **Change** column is what this spec adds; a blank cell means the tool keeps today's behaviour.

| Tool (plugin) | Runs today | Runs by default | Mac exception? | Approval / escalation | Change |
|---|---|---|---|---|---|
| `box_shell`, `box_write_file` (computer) | Box | **Box** | no | Surface `box_shell` (auto-review): the reviewer may allow; a destructive command forces a card; vault placeholders go through the strict `vault_use` gate | |
| `box_read_file`, `box_list_directory` | Box | **Box** | no | Ungated (read only inside the box) | |
| `execute` (code) | Box | **Box** | no | None itself; every tool it calls goes through the full pipeline | |
| `computer` (computer) | Box screen + Chromium | **Box** | no | Surface `computer` (needs-approval), except screenshot, wait, cursor_position, mouse_move and done; `gateWhenTainted`; login, payment and send are destructive and always get a card | |
| `vault_fill` (vault) | Box Chromium | **Box** | no | Strict `vault_use` on `outbound`, with the site check and optional Touch ID | |
| `deliver` (computer) | Box → Bot files | **Box → server** | no | None (it writes Boathouse data) | |
| `claude_code_start` and its session tools | **Mac** (the server spawns `claude`) | **Box** | only if asked | Box: the hook goes to `hookDecision` (§7.3). Mac: a card on surface `host_shell`, eligible for the per-chat Mac grant, never for a subagent or unattended run | **Default flips to box (§7.1)** |
| `claude_code_merge` | Mac (host QA + merge) | **Box QA**, then a host `git merge` with no repo code run | host QA only after a two-click confirm | The inbox Push is clicked by the owner, as today (§7.4) | **QA moves into the box** |
| `codex_run`, `cursor_run` | Mac | Mac until Phase 5, then **Box** | yes until Phase 5 | Surface `host_shell`: always a card, or the per-chat Mac grant | Phase 5 moves them |
| `host_shell`, `host_session_*` (mac) | Mac via the daemon | **Mac exception only** | yes | Surface `host_shell` (needs-approval). **The auto path is never allowed** (§3A.4). The first call in a chat gets the card "Use your Mac in this chat?", and the per-chat grant covers later calls. Destructive, danger-list, tainted and Ask calls get a card even with the grant. The daemon's own `localToolPermission` check stays as a second gate. | **Close the `decide` gap** |
| `host_read_file`, `host_list_directory` | Mac via the daemon | **Mac exception only** | yes | Surface `host_read` (needs-approval). Same grant and auto rules as `host_shell` | same |
| `host_write_file` | Mac via the daemon | **Mac exception only** | yes | Surface `host_write` (needs-approval). Same rules | same |
| `chrome` (chromectl) | Owner's Chrome (extension) | **Mac exception** for logged-in sites; **Box** Chromium (`computer`) for everything else | yes | Surface `browser` (needs-approval). Read-only actions on allow-listed sites skip the card (`skipApproval`). Sensitive actions or unlisted sites are destructive and always get a card. "Always allow site" adds the site. | The prompt and tool description prefer `computer` unless the task needs the owner's logins |
| `messages_threads`, `messages_read`, `messages_search`, `contacts_find` (imessage) | Mac via the daemon, **ungated** | **Mac exception** | yes | **New:** surface `host_read`, so the first read in a chat gets a card and the per-chat Mac grant covers the rest | **Reads gain approval (Q14)** |
| `messages_send` | Mac via the daemon | **Mac exception** | yes | Surface `outbound`: a card, or "send without asking" for allow-listed recipients on untainted turns; 15 s cancellable hold | |
| `gmail_*`, `calendar_*`, `tasks_*`, `drive_*`, `docs_*`, `sheets_*` (google) | API | **API** | no | Reads are ungated. Edits (`write:true`) use `writes` (auto-review). `gmail_send`, `calendar_rsvp`, and `calendar_create` with attendees use `outbound` (needs-approval). Connected-plugin outbound tools default to policy `ask`. | |
| MCP tools (mcp) | Remote API | **API** | no | Policy `ask` by default; `write:true` → `writes` | |
| `web_fetch`, `web_search` (web) | Server → internet | **Server** | no | Ungated until the turn is tainted, then `outbound`; trusted sites skip | Optional: route through the box egress proxy (Q16) |
| `file_create`, `file_edit`, `file_move` (files) | Server, Bot files folder | **Server** (Boathouse data) | no | Ungated (Bot's own folder; versioned) | |
| `file_delete` | Server | **Server** | no | Ungated; goes to Trash for 30 days | |
| `file_list`, `file_read`, `file_search`, `attachment_read`, `share_page` | Server | **Server** | no | Ungated | |
| `routine_*`, `outcome_*` | Server | **Server** | no | Surface `automation_write` (auto-review), `gateWhenTainted` for create and update | |
| `ask_bot`, `task`, `spawn_subagent`, `run_in_background`, `message_bot` | Server | **Server** (children inherit box placement) | no | Surface `subagent` (always-allow). Children never get Mac exceptions | **Children: no Mac exceptions** |
| memory, canvas, genui, documents, voice, meetings, notify, ctx, todo, skills, `ask_owner`, `submit_plan` | Server | **Server** | no | As today, mostly ungated (Boathouse state); notify reaches only the owner | |
| iOS simulator / `xcodebuild` | Mac via `host_shell` (if at all) | **Mac box** (Tart, Phase 4) | only if no Mac box is available | Box: as `box_shell`. Mac: `host_shell` card, never a standing grant, and never unattended | New with Phase 4 (Q15) |

### 3A.3 Escalation ladder

Each step needs more owner involvement than the one before it.

1. **Box, Server and API reads** run under the surface mode and autonomy level. On the box surfaces the reviewer can allow. Destructive, tainted and Ask calls always get a card.
2. **API writes** use `writes` (auto-review).
3. **Anything that reaches other people** uses `outbound`. This means email, Calendar invites, Messages, posting, and paying.
   - It needs approval; the reviewer can only block or escalate.
   - Sends to allow-listed recipients go through without asking only on untainted turns.
4. **Mac exception, reading** (`host_read`, Messages reads, `chrome` reads on unlisted sites):
   - Always a card the first time in a chat. Approving it grants the Mac for that chat.
   - The grant is in memory and ends when the chat closes or the server restarts.
5. **Mac exception, writing or running** (`host_shell`, `host_write`, `chrome` actions, host Claude Code, host QA):
   - A card, or the per-chat grant.
   - Destructive, danger-list and tainted calls get a card even with the grant.
   - Host QA on a box branch always takes two clicks.
6. **Unattended Mac exception:**
   - Refused unless a standing per-Bot, per-tool grant was made in Settings.
   - Even with that grant, a destructive call gets a card that expires in 10 min (H4).

Every rung writes the audit row it writes today (`approval_requested`, `approval_decided`, `tool_call` with `authorizedBy`). The Mac exceptions also add `mac_exception {tool, chatId, grant:'card'|'chat'|'standing'}`.

### 3A.4 Enforcement (harness, not prompt)

- **`ToolDef.runsOn`** is a new generic field on `ToolDef` (`tools/types.ts`): `'box' | 'server' | 'api' | 'mac' | 'chrome'`. Each plugin declares it for its tools. `toolWhere` (`packages/protocol/src/where/where.ts:9`) reads `runsOn` from the tool list in the snapshot instead of its name regexes, so the "where" labels in the UI cannot drift from the code. A test fails if any tool lacks `runsOn`.
- **The `decide` gap gets closed.** `gateDecision` (`toolpipeline.ts:25`) today computes `auto` without looking at the surface or at `destructive`. With `assistant.decide` on (the default), a `host_shell` call that misses the danger list runs with no card (`authorizedBy:'standing'`). Only the daemon's own default-ask permission stops it.
  - Fix: `auto` and `plan` also require `!destructive && runsOn ∉ {'mac','chrome'}`. The loop passes `runsOn` in. This is a generic rule about where a tool runs, not a feature name in core.
  - `chrome`'s `skipApproval` for allow-listed read-only actions and the per-chat Mac grant still apply, because they are checked before `gateDecision` (`loop.ts:1341-1381`).
- **No silent fallback.**
  - `box_*`/`computer` failures return the reason and never retry on the Mac.
  - `claude_code_start` with `where:'box'` fails if the box is unavailable.
  - Starting on the host takes its own card. The `where` argument can only narrow a Bot's configured place, never widen it.
- **Mac exceptions are blocked for children and unattended runs.** `runsOn ∈ {'mac','chrome'}` tools are refused in children (generalising `childExcluded`). In routine, trigger and background turns they are refused unless a standing grant exists. This check happens in the loop where `initiator` is known.
- **The prompt still explains it.** The existing text ("default to the box; the Mac only for the owner's files, apps or sessions", PR #243) stays, and the tool descriptions say where each tool runs. The harness enforces; the prompt explains (HARDENING principle).

## 4. Architecture

```mermaid
flowchart LR
  subgraph Mac["Owner's Mac"]
    UI["Desktop / iOS<br/>Box panel, Terminal, Screen"]
    subgraph Server["Boathouse server (127.0.0.1:4000)"]
      Loop["Bot loop + tools<br/>claude_code_start(where)"]
      CC["claude-code plugin<br/>runner / boxrun / boxrepo / policy"]
      Comp["computer plugin<br/>BoxProvider, link.ts, limits.ts"]
      Appr["approvals + audit + vault"]
      Rec["recovery plugin"]
      Cred["credential-store"]
    end
    Host["Host repo (.git)"]
  end

  subgraph Box["Bot box (Apple container microVM)"]
    sup["boxsup (root, tiny)<br/>pty owner, setpriv drop"]
    boxd["boxd (uid boxd)<br/>link, hook relay, auth proxy,<br/>event ring, budget"]
    claude["claude (uid box)<br/>cwd /home/box/work/REPO/WT"]
    hook["boxd-hook"]
    managed["/etc/claude-code/<br/>managed-settings.json (root)"]
    qa["QA: repo tests, xvfb,<br/>Chromium, Playwright"]
  end

  Cloud["Cloud box (E2B)<br/>same image"]
  MacVM["Mac box (Tart)<br/>Xcode + simulator"]
  API["api.anthropic.com"]

  UI -- "HTTP + SSE / WS (owner token)" --> Server
  Loop --> CC --> Comp
  CC --> Appr
  Comp -- "exec -i -u boxd boxd link<br/>NDJSON over stdio" --> boxd
  boxd -- "ctl socket (0600)" --> sup
  sup -- "pty master" --> claude
  managed -. "permission floor + hooks" .-> claude
  claude -- "hook cmd" --> hook -- "hook.sock" --> boxd
  claude -- "ANTHROPIC_BASE_URL" --> boxd -- "real key added" --> API
  claude --> qa
  Comp -- "git bundle in / copyOut" --> Host
  Cred -. "secret.grant (memory only)" .-> boxd
  Comp -- "provider SDK stream" --> Cloud
  Comp -- "tart exec / ssh stdio" --> MacVM
  Rec -- "hello{epoch,lastSeq}" --> Comp
```

Key properties:

- **Server-initiated stdio only.** Every byte between the server and the box rides a process the server spawned through the provider: `container exec`, `docker exec`, the E2B command stream, or `tart exec`. The box has no route to `127.0.0.1:4000`, and no host listener is added.
- **The pty is held by root, not by `box`.** Earlier drafts used tmux as uid `box`. That would let any box process run `tmux send-keys` and answer approval prompts. Now `boxsup` holds every pty master, and only `boxd` can write to it, on behalf of the owner's terminal or `claude_code_steer`. `TIOCSTI` injection is turned off (§11.2).
- **The daemons outlive the link.** `boxsup` and `boxd` start at provision and keep running when the link process dies (server restart, app quit, Mac sleep). On reconnect the server sends `hello{epoch, lastSeq}` and `boxd` replays.

## 5. BoxProvider

### 5.1 Interface

`Sandbox` (`slots.ts:47`) stays the provider contract. Box sessions add only:

```ts
// slots.ts (additions, generic)
export interface BoxInfo {
  os: 'linux' | 'macos'
  where: 'local' | 'cloud'
  /** Read from /var/lib/boxd/info.json at provision; absent on old images. */
  boxd?: { version: string; claude?: string; epoch: string }
}
export interface Sandbox {
  // ...existing members unchanged
  info?(agentId: string): Promise<BoxInfo>
  // existing spawn gains one option:
  spawn?(agentId: string, argv: string[], o: { onStdout(s: string): void; onStderr(s: string): void; user?: 'box' | 'boxd' }): Promise<SandboxProc>
}
```

- `spawn` carries the `boxd link` channel, as `exec -i -u boxd`. It is already used for code mode. The terminal rides the link (§6.2), so no TTY argv method is needed.
- `copyOut` brings bundles out. Bundles go **in** as `put` frames over the link.
- **New slot `mac-sandbox`.** Same interface, separate slot id. A Bot always has a Linux box but only leases a Mac box for QA (§5.5). The slot is added to `SLOT_IDS` (`packages/protocol/src/index.ts:1553`) and `SLOTS` (`slots.ts:12`).

### 5.2 Local default: Apple `container`

This is already implemented (`backend.ts` `appleBackend`). For boxes it needs:

- **macOS 26 is a hard requirement.** On older macOS `apple-container` is not offered, and Settings › Computer says "Apple containers need macOS 26 on Apple silicon. Using Docker."
- **CC boxes get 4 GB by default.** Today's default is 2 GB. Claude Code plus `pnpm install` plus Playwright probably does not fit in 2 GB (**UNVERIFIED**, measured in Phase 0). The existing 1/2/4/8 select stays.
- **The cap stays.** The Apple cap formula on a 16 GB Mac gives `floor(16 × 0.4 / 2.5) = 2` running boxes.

### 5.3 Fallback: Docker, and Lima through Docker

`docker` stays a provider. **Lima needs no new backend.** `limactl start template://docker` exposes a Docker socket, so Settings › Computer gets "Docker (Lima)". That choice:

- sets `computer.dockerHost`;
- makes `backend.ts` pass `DOCKER_HOST` to the spawned `docker`.

Isolation is one shared kernel, as with Docker Desktop. The Box panel states this in one line. This is the option for Macs older than macOS 26.

### 5.4 Cloud provider: E2B first, Daytona second

Cloud boxes keep running while the Mac sleeps and cost no local RAM or disk. The comparison below is from vendor docs read 2026-10-27, **UNVERIFIED** against a live account:

| | E2B | Daytona |
|---|---|---|
| Isolation | Firecracker microVM | container sandboxes |
| Image | custom template from a Dockerfile (**UNVERIFIED** for our image) | OCI image / snapshot |
| Long runs | 24 h continuous on Pro, 1 h on Base. Pausing resets the window, and paused state is kept ([E2B lifetime FAQ](https://docs.e2b.dev/faq/sandbox-lifetime)). | Auto-stop after 15 min idle (configurable, 0 = off). Auto-archive after 7 days stopped ([Daytona sandboxes](https://www.daytona.io/docs/en/sandboxes)). |
| Pause keeps memory | Yes, filesystem and memory; network connections drop ([novita E2B persistence](https://novita.ai/docs/guides/sandbox-e2b-sandbox-persistence)) | Stop keeps only the filesystem (**UNVERIFIED**) |
| Exec stream | SDK `commands.run` with stdin, and pty | SDK process exec and sessions |

**Recommendation: E2B.** Pause-with-memory fits daemons that keep their pty, and Firecracker fits the VM-per-box model. Daytona is the fallback behind the same interface.

`plugins/computer/cloud-e2b.ts` maps:

- `exec`/`spawn` to the SDK command API (`user` maps to the SDK's user option);
- `snapshot` to pause;
- `stop` to pause;
- `reset` to kill plus a new sandbox.

The E2B key is held in the `credential-store` slot as `e2b_api_key`. The link runs over the SDK stream, so §6 is unchanged.

### 5.5 Mac box: Tart for iOS QA

- **Image and driver.** A Tart VM from a `macos-*-xcode` image, with `boxsup` as a LaunchDaemon and `boxd` as a LaunchAgent for a `boxd` user. `claude` and QA run as `box`. Slot `mac-sandbox`, provider `tart`, in `plugins/computer/tart.ts`. It is driven by the `tart` CLI: `clone`, `run --no-graphics`, then `exec` where available, else `ssh` to `tart ip`.
- **Hard limit of 2 Mac boxes per Mac.** Apple's licence allows two additional macOS instances per Mac, and Virtualization.framework refuses a third ([Apple forum](https://developer.apple.com/forums/thread/729580), [Cirrus Labs](https://cirrus-ci.org/blog/2022/07/07/isolating-network-between-tarts-macos-virtual-machines)). The provider counts running Tart VMs and refuses with "Two Mac boxes are already running. Stop one from the Box panel."
- **Leased, not per Bot.** Each Mac box needs tens of GB of disk and about 8 GB of RAM with Xcode (**UNVERIFIED**). A Bot leases one (`mac_box_lease`, Phase 4) and gets a clone of the golden image. The lease is returned when the QA session ends, after 30 min idle, or on Stop.
- **This Mac cannot host one today.** It has 6.6 GB free and 16 GB RAM, and the provider has a 60 GB free-disk floor. See Q4.
- **Tart's licence was not confirmed** by the search done for this spec. See Q5.

### 5.6 Choosing a provider

The lookup order stays as it is (`slots.ts:274`): `agent.capabilities.sandbox`, then `settings.capabilities.sandbox`, then the slot default.

The default flips from `docker` to `apple-container` when `container` is installed and running (`SLOT_DYNAMIC.sandbox`). This is Q2. Switching never copies volumes (`docs/apple-container-eval.md`).

## 6. In-box daemons

Both daemons are built from a new `packages/boxd` package: Node 20 ESM with no npm dependencies, one esbuild bundle installed at `/opt/boathouse/boxd/` (root-owned, 0755). They need three new users in the image:

- `boxd` (1102), no login shell, with home `/var/lib/boxd` (0700);
- `box` (1100, existing);
- `chrome` (1101, existing).

### 6.1 Processes

`box-provision` already runs as root at box start (`docker.ts:358`).

- **`boxsup`** (root) is started by `box-provision` under a respawn loop. It is deliberately tiny, about 150 lines, and does only four things, all over `/run/boxd/sup.sock` (0600, owner `boxd`):
  - `open{sessionId, argv, cwd, env, cols, rows}`: allocates a pty with util-linux `script -qfec`, or with `posix_openpt` through a small node addon if `script` is unsuitable (Phase 0), then runs `setpriv --reuid=box --regid=box --init-groups --inh-caps=-all --no-new-privs -- <argv>` in `cwd`;
  - `write{sessionId, bytes}`;
  - `resize`;
  - `kill{signal}`.

  It streams pty output and exit status back. Pty masters stay open when `boxd` restarts, and `boxd` re-attaches and asks for each session's screen buffer, 512 KB, the same as `term.ts:20`.

  Root is needed only for `setpriv`, because `no-new-privileges` rules out file caps. Root never runs repo code.
- **`boxd serve`** (uid `boxd`) is also started by `box-provision`, through `setpriv` and a respawn loop. It owns:
  - the link endpoint `/run/boxd/ctl.sock` (0600, `boxd`);
  - `/run/boxd/hook.sock` (0660, group `box`), which `claude`'s hook processes need;
  - the auth proxy on `127.0.0.1:8787`;
  - per-session settings files in `/run/boxd/cc/` (owned by `boxd`, 0644);
  - an event ring buffer of 10,000 events or 8 MB, mirrored to `/var/lib/boxd/events.ndjson`.
- **`boxd link`** is what the server spawns, as `exec -i -u boxd <name> /opt/boathouse/boxd/boxd link` through `Sandbox.spawn({user:'boxd'})`. It pipes stdio to `ctl.sock`. There is one link per box; a new link replaces the old one, which receives `bye{reason:'replaced'}`.
- **`boxd-hook <event>`** is run by `claude` as uid `box`. It reads the hook JSON on stdin and sends it to `hook.sock`.
  - For `PreToolUse` it waits up to 25 s.
  - **It fails toward a prompt, never toward allow.** If the link is down, the socket is unreachable or the request times out, it prints `permissionDecision: "ask"` and exits 0. Earlier drafts printed nothing, which lets `acceptEdits` or a project allow rule run the tool.
  - If `boxd-hook` is killed instead, the managed permission floor (§7.3) still makes Claude Code prompt.
- **`claude`** runs as uid `box` under `boxsup`'s pty.

### 6.2 Wire protocol (server ↔ boxd)

NDJSON over the link's stdio: one frame per line, at most 1 MiB per line. Each frame is `{v:1, t, id?, ...}`, and replies echo the `id`. Types live in `packages/protocol/src/boxd.ts` with zod schemas, shared by `packages/boxd` and the server.

Server → box:

| `t` | Fields | Reply | Phase |
|---|---|---|---|
| `hello` | `epoch?` (last seen), `lastSeq`, `serverVersion`, `serverTime` | `ready{version, claude, epoch, seq, sessions:[{id, state, pid}]}` | 1 |
| `secret.grant` | `name:'anthropic'`, `header:'x-api-key'\|'authorization'`, `value` | `ok` | 1 |
| `secret.revoke` | `name` | `ok` | 1 |
| `put` | `path` (under `/home/box/.boathouse/in/`), `chunk` (base64, 256 KiB), `last` | `ok{bytes}` | 1 |
| `cc.start` | `sessionId`, `cwd`, `args[]` (from `claudeArgs`, prompt passed as argv after `--`), `env{}` (allowlisted), `budgetUsd`, `models[]` | `ok{pid}` | 1 |
| `cc.input` | `sessionId`, `text`, `submit:boolean` (writes text, then CR after `submitMs`, like `term.ts`'s send/submit split) | `ok` | 1 |
| `cc.stop` | `sessionId`, `signal` | `ok` | 1 |
| `pty.attach` / `pty.detach` | `sessionId`, `cols`, `rows` | `ok{buffer}` then `pty.data` frames | 1 |
| `pty.write` | `sessionId`, `bytes` (owner terminal keystrokes only) | — | 1 |
| `pty.resize` | `sessionId`, `cols`, `rows` | — | 1 |
| `hook.reply` | `reqId`, `decision: allow\|deny\|ask`, `reason?` | — | 1 |
| `exec` | `argv`, `cwd`, `timeoutSec`, as uid `box` (repo QA) | streamed `out` + `exit` | 1 |
| `ack` | `seq` | — | 1 |
| `ping` | — | `pong{seq, memAvail, diskAvail, guestTime}` | 1 |
| `read` / `ls` / `cdp` / `rfb` | daemon `RequestFrame` shapes (`protocol:1227`) + byte streams | | 5 |

Box → server:

| `t` | Fields | Phase |
|---|---|---|
| `event` | `seq`, `sessionId`, `kind:'hook'\|'proc'\|'stderr'\|'usage'`, `data` | 1 |
| `hook.req` | `reqId`, `sessionId`, `event:'PreToolUse'`, `payload`, `resolved?:{[path]:realpath}` | 1 |
| `pty.data` | `sessionId`, `bytes` (base64) | 1 |
| `bye` | `reason` | 1 |

Rules:

- **Box frames are untrusted input.** Each one is validated against its zod schema and size-capped. Frames whose `sessionId` does not belong to this box's Bot are rejected. Everything passes `ctx.vault.scrubAll` before it reaches the transcript or the logs.
- **Process state comes from `boxsup`, not from hooks.** `event{kind:'proc'}` (started, exit code) is the authority for `running`, `failed` and `stopped`. Hook events (SessionStart, Stop, Notification) only add detail. A forged `Stop` from a box process can therefore send an early `report()` to the Bot. It cannot mark a live session stopped or end it. This is accepted residual risk (§11.2).
- **`hook.req` limits, per session.** At most 4 can be pending, and at most 300 judge calls per hour. Above that the server replies `ask` without calling the judge.
- **Timeouts.** A `hook.req` gets an answer within 25 s or `ask`. Other requests time out after 30 s and fail; they are not retried.
- **Reconnect.** Backoff is 1, 2, 5, 15, then 30 s. `hello{epoch, lastSeq}` triggers a replay of `seq > lastSeq`. A new `epoch` (the box or its volume was recreated) means `lastSeq` is meaningless, so the server resets to 0 and rebuilds state from `ready.sessions`. A ring overflow sends `event{kind:'proc', data:{gap:true}}` first.
- **Clock skew.** If `|guestTime - serverTime| > 5 s` on `hello`/`pong`, `boxd` asks `boxsup` to set the clock. Secret TTLs are enforced by the server, which revokes them, never by the guest clock.
- **Secrets live only in memory.** `secret.grant` values live in `boxd` memory only: never on disk, never logged. They are dropped on revoke or when `boxd` restarts. The server re-grants on `ready` and revokes when the box has no live sessions.

### 6.3 Auth proxy

- **What claude sees.** `claude` starts with `ANTHROPIC_BASE_URL=http://127.0.0.1:8787` and `ANTHROPIC_API_KEY=bx-<sessionId>-<random>`. That key is a per-session accounting token, not a secret, because any box process can read it. Claude Code would otherwise ask whether to use a custom API key. To prevent that, `boxd` seeds `~/.claude.json` before the first start with:
  - `customApiKeyResponses.approved` set to that token's suffix;
  - `hasCompletedOnboarding: true`;
  - trust accepted for the session `cwd`.

  The exact keys are **UNVERIFIED** and are pinned in Phase 0 for the pinned CLI version. The trust and sign-in stdout watchers from `runner.ts:489-505` are ported to `pty.data`, as a fallback.
- **What it forwards.** `boxd` accepts only `POST /v1/messages*` and `GET /v1/models` with a known session token. It replaces the auth header with the granted credential and streams to `api.anthropic.com` over TLS. Everything else gets 403.
- **Budget.** `boxd` parses `usage` from each response and emits `event{kind:'usage'}`, which feeds the ledger (source `claude-code`, `where:'box'`). When a session's estimated spend reaches `budgetUsd` (`maxBudgetUsd`, default 10), its later requests get 402 with a clear message. The cap is enforced, not just counted.
- **Models.** Requests whose `model` is not in `cc.start.models` get 403. The default allowlist is the session model plus the CLI's small fast model.
- **Where the real key is.** It is never in the box user's env, argv, disk or memory. Test S1 checks this.
- **Subscription login (`auth:'cli'`).**
  - The macOS keychain login cannot be copied into a Linux VM.
  - A `claude setup-token` OAuth token *could* be granted the same way, as `authorization: Bearer`. Whether Claude Code then sends the OAuth-specific headers is **UNVERIFIED**.
  - Phase 0 tests it. If that fails, Phase 1 box sessions are `auth:'apiKey'` only. This is Q1.

### 6.4 Why not the `/uc/*` daemon protocol

The daemon dials **out** over HTTP. A local box would need a route to the server, which means binding it on the vmnet gateway (`192.168.64.1`) where every box can reach it. The stdio link needs no listener and reuses `Sandbox.spawn`. A cloud provider's exec stream has the same shape.

## 7. Claude Code in the box

### 7.1 Where a session runs

- `CodeConfig` (`packages/protocol/src/index.ts:~1856`) gains `where: 'box' | 'host'`. **The default is `'box'`** (rule §3A). While Phase 1 is landing it sits behind a Dev-mode flag, and it becomes the default for every Bot once the Phase 1 exit criteria pass (§13).
- `'host'` is a Mac exception.
  - It is picked per session: `claude_code_start{where:'host'}`, only when the owner asked for it.
  - It goes through a `host_shell` card, which the per-chat Mac grant can cover.
  - It is refused for subagents and unattended runs.
  - The per-Bot setting "Run Claude Code on this Mac" in the Bot editor's Coding section makes the host the Bot's default place. The owner sets this in Settings, the Bot cannot. Even then, every session start shows the card.
- `claude_code_start` (`plugins/claude-code/tools.ts:38`) gains an optional `where`. On its own it can only narrow. Widening `box` → `host` requires the card above.
- `CodeSession` (`protocol:~1884`) gains:

  ```ts
  where?: { kind: 'host' } | { kind: 'box'; agentId: string; provider: string; root: string; epoch: string }
  ```

- `runner.ts` `spawn()` (`:352`) branches once: `where.kind === 'box'` goes to `boxrun.ts` `spawnInBox(rec)`.
- After spawn, the existing paths run unchanged: `onHook`, `syncCard`, `report`, `claude_code_wait`, the turnId guard and the worker tree.

### 7.2 Mode

- **Box sessions are always Live mode:** an interactive `claude` under `boxsup`'s pty, with args from `claudeArgs` (`interactive.ts:10`). The prompt is passed as argv after `--`, never through a shell string.
- **Updates and non-essential traffic are off:** `DISABLE_AUTOUPDATER=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. The CLI version is pinned in the image.
- **No SDK path in the box.** It would need a second agent program in the box with its own approvals plumbing (YAGNI).
- **Bypass flags are checked twice.** `assertSafeArgs` runs on the server before `cc.start`. `boxd` (`safe.ts`) refuses `--dangerously-skip-permissions`, `--permission-mode bypassPermissions` and `--allow-dangerously-skip-permissions` again, even if the server sent them.

### 7.3 Hooks, permission floor and approvals

**The managed settings are the floor.** The image ships a root-owned `/etc/claude-code/managed-settings.json` (0644) that the `box` user cannot change. It contains:

```json
{
  "permissions": { "defaultMode": "default", "disableBypassPermissionsMode": "disable" },
  "allowManagedPermissionRulesOnly": true,
  "allowManagedHooksOnly": true,
  "hooks": { "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "/opt/boathouse/boxd/boxd-hook PreToolUse" }] }], "...": "same for SessionStart, UserPromptSubmit, PostToolUse, Notification, Stop, StopFailure" }
}
```

What these settings do:

- **Project and user settings cannot loosen the floor.** A `permissions.allow` or `defaultMode` written into `<worktree>/.claude/settings*.json` or `~/.claude/settings.json`, by the model or by a repo commit, is ignored, because only managed rules and managed hooks count.
- **Without a hook decision, Claude Code always prompts.** The one exception is the `acceptEdits` mode that `auto` maps to (`CLI_MODE`, `interactive.ts:7`), which auto-accepts edits inside `cwd`. That is the same as on the host.
- **The managed keys are UNVERIFIED** for the pinned CLI version (`allowManagedPermissionRulesOnly`, `allowManagedHooksOnly`, `disableBypassPermissionsMode`). Phase 0 confirms each one. Any key that is missing becomes a refusal in `boxd`: it does not start `claude` while a project or user settings file contains `bypassPermissions` or allow rules. That check races with file writes (TOCTOU), so it is a fallback and only acceptable for Phase 1 with the risk written down.
- **Repo hooks do not run in the box** (`allowManagedHooksOnly`). They are untrusted repo code, and the only one that matters is Boathouse's. Q12 asks whether that is acceptable.
- **Boathouse's own rules decide.** Its hook is the only one, so "never override a hook deny" means Boathouse's rules: a rule deny is final, and the judge cannot produce allow from a deny. Test H2 also checks that a Claude Code permission `deny` rule in the managed file wins over a hook `allow`.

**A `PreToolUse` request goes like this:**

1. `boxd` resolves the realpath of any `file_path`/`path` argument through `boxsup` (root can read `/home/box`), then sends `hook.req{…, resolved}` to the server's `hookDecision(sessionId, payload, env)` (`policy.ts:253`). This is the same function as today.
2. `classify()` gets a **policy environment** instead of `os.homedir()`: `{home:'/home/box', root: rec.where.root, inBox:true, resolved}`. The rules are unchanged, with two additions that apply on host and box alike:
   - path checks use the resolved path when one is given, so a symlink in the worktree pointing at `~/.claude` is caught;
   - writes to `**/.claude/**`, `.mcp.json` and `.claude.json` are **ask**, even inside the worktree.
3. Gray cases go to `llmJudge` (low model, 8 s, allow or ask only), as today.
4. On **ask**, Claude Code shows its TUI prompt, and `Notification{permission_prompt}` marks the session `waiting` and tells the Bot (`runner.ts:436-440`). The owner answers in the Terminal tab (`pty.write`, owner token only). Phase 2 adds an approval card that answers it with `cc.input`, so it can be done from chat or iOS.
5. Each decision is audited as `cc_hook_decision {sessionId, tool, decision, by:'rule'|'judge'|'owner', where:'box'}`. The existing notes ("Auto-approved / Escalated to you") stay.

**Box-specific relaxation is not in Phase 1** (Q7).

### 7.4 Repo in, QA, branch out

Phase 1 needs no git credentials in the box.

**In** (`plugins/claude-code/boxrepo.ts`):

1. The host must have a full, non-shallow repo, and `base` must resolve to a commit. The repo is refused with a clear message if `.gitmodules` exists or `git lfs ls-files` is non-empty; both are unsupported in Phase 1.
2. On the host, through `git.ts` `SHAPES` with a new `bundle` shape: `git bundle create - <baseRef>`, where `baseRef` is the resolved ref, for example `refs/remotes/origin/main`.
3. The bundle is streamed in as `put` to `/home/box/.boathouse/in/<repo>.bundle`. The upload is written by `boxd` with `O_NOFOLLOW` into a directory that `boxsup` creates fresh as `boxd:box 0750`, so a `box`-planted symlink cannot redirect the write.
4. In the box, as `box`:
   - `git clone --no-checkout <bundle> /home/box/work/<repo>` if the clone is missing, else `git fetch <bundle> '+refs/*:refs/remotes/host/*'`;
   - then `git worktree add /home/box/work/<repo>/.claude/worktrees/<slug> -b bot/<slug> <base-sha>`, which mirrors `addWorktree` (`git.ts:52`). The base SHA is explicit, so a stale local base never matters.
5. Only committed history comes over: no untracked files, no `.env`. A host worktree today behaves the same way. QA that needs env values uses vault placeholders through `exec`, a Phase 2 item (Q13).

**QA in the box.** This is Phase 1, and it closes the gap where box-written code would run on the Mac.

- `claude_code_merge` on a box session runs the repo QA command (`repo.qa`, else `pnpm install --frozen-lockfile && pnpm typecheck && pnpm test`) **in the box** as `box`, through the `exec` frame, at the session branch's HEAD.
- Output streams into the merge card. A non-zero exit stops the merge.

**Out**, after box QA passes:

1. In the box: `git bundle create /tmp/out.bundle bot/<slug> ^<base-sha>`.
2. `copyOut` (100 MB cap).
3. On the host: `git fetch <bundle> bot/<slug>:refs/heads/box/<agent>/<slug>`.
4. `merge.ts` runs with a new `qa:'box-passed'` mode. It skips host QA and does the clean-tree check, `merge --no-ff` into `repo.mergeInto`, and the owner-clicked inbox Push, all as today.
5. Fetch and merge run no repo code. Git does not run hooks that come from fetched content; `.git/hooks` are the host's own.
6. **Host QA on a box branch** is offered only behind a two-click confirm: "This runs code the Bot wrote on your Mac". It runs in a throwaway host worktree with `childEnv()` (`term.ts:11`) and none of `buildEnv('cli')`'s credentials.

### 7.5 Starting a session (Phase 1)

```mermaid
sequenceDiagram
  participant Bot as Bot loop
  participant CC as claude-code (server)
  participant Box as computer / BoxProvider
  participant D as boxd
  participant S as boxsup
  participant C as claude (uid box)
  Bot->>CC: claude_code_start{repo, prompt}
  CC->>CC: admit() + admitDisk() + budget + assertSafeArgs
  CC->>Box: ensure box, info() (boxd, claude, epoch)
  CC->>Box: spawn(['boxd','link'], {user:'boxd'})
  CC->>D: hello{epoch,lastSeq} → ready{sessions}
  CC->>D: secret.grant{anthropic}
  CC->>D: put bundle → clone/fetch, worktree add (exec as box)
  CC->>D: cc.start{sessionId, cwd, args, budgetUsd, models}
  D->>S: open{argv, cwd, env}
  S->>C: setpriv --reuid=box … claude … -- prompt
  S-->>D: proc started{pid} → event{proc} → running
  C->>D: boxd-hook PreToolUse{Bash: pnpm test}
  D->>CC: hook.req{payload, resolved}
  CC->>CC: hookDecision → classify / llmJudge
  CC-->>D: hook.reply{allow}
  D-->>C: permissionDecision allow
  C->>D: hook Stop → event → report() to Bot
  Bot->>CC: claude_code_merge
  CC->>D: exec QA in box → exit 0
  CC->>Box: bundle out → copyOut → host fetch → merge.ts (qa:'box-passed')
```

## 8. Lifecycle, recovery, sleep, limits

### 8.1 Snapshot and resume

- Existing snapshots copy the `home` and `chrome` volumes (`docker.ts:424`). That covers repos, worktrees and `~/.claude/projects/*.jsonl`, which `--resume` needs.
- **Before a box CC session starts, a snapshot is taken automatically**, at most once every 6 h per box. It is skipped while another session runs in that box, because a snapshot stops the box; the card says so. The session card offers "Restore box to before this session" behind a two-click confirm.
- **Resume:** `claude_code_resume` (`tools.ts:161`) sends `cc.start` with `--resume <sdkSessionId>`, or `--continue`.

### 8.2 Crash recovery

- **Server restart.**
  - `recoverSessions` (`runner.ts:686`) hands box sessions to `boxrun.recover()`, which re-links each box that has non-terminal box sessions.
  - Sessions that `ready` lists as alive return to `running`, and their events are replayed from `seq`. The rest become `idle` with the "Resume continues it" note.
  - While the link is down, `boxd-hook` answers `ask`. Claude Code keeps working on edits allowed by its mode and prompts for everything else.
- **`plugins/recovery`.** `ccAlive` (`reconcile.ts:45`) gets a box branch that **replaces** the host checks (pid, `claude agents`, transcript mtime) wholesale when `e.data.where === 'box'`. An unreachable link is `undefined` (unknown), never "dead". `sync.ts` writes `where` and `epoch` into the journal entry.
- **App quit.** Apple `container` VMs are not children of the app, so they keep running. No idle timer runs while the server is down. The next boot's `adoptRunning` re-arms it, which is acceptable.
- **`boxd` crash.** The respawn loop restarts it. Ptys stay with `boxsup`, the event ring reloads from disk, and secrets are re-granted on `ready`.
- **`boxsup` crash.** The sessions' ptys close, and `claude` gets SIGHUP and exits. The sessions become `idle` with Resume, and the transcripts survive in the volume. `boxsup` has a small surface on purpose.
- **Box crash or OOM.** The session becomes `failed` with "The box stopped (out of memory?)", using provider state plus `dmesg` when it is readable. The box restarts lazily, and Resume works.
- **Box recreated** (image `:3` recreate, Update, Reset). There is a new `epoch`, so `lastSeq` is reset and the old sessions become `idle`. The volume is kept on Update, so they can resume; on Reset they are gone.

### 8.3 Mac sleep

Apple VMs freeze with the host. On wake:

- `boxsup`, `boxd` and `claude` continue;
- in-flight API streams may break, and Claude Code retries them (**UNVERIFIED** for long sleeps);
- the link gets EOF and the server re-links;
- the sleep-gap reconcile in `plugins/recovery` re-checks liveness;
- clock skew is corrected on `hello` (§6.2);
- a `hook.req` that was in flight across the sleep timed out to `ask`, leaving a TUI prompt. Phase 2's approval card turns it into a chat or iOS card.

Option Q6 is a Settings › Computer switch, **"Keep the Mac awake while a box session runs"**, off by default. It uses Electron `powerSaveBlocker.start('prevent-app-suspension')` while any box session is `running`.

Cloud boxes do not sleep with the Mac. They buffer events until the server returns.

### 8.4 Resource limits

| Limit | Value | Enforced by |
|---|---|---|
| Box memory | per-box 1/2/4/8 GB; CC boxes default 4 | provider `run --memory` (exists) |
| Box CPUs | 2, becomes a per-box pref (2/4) | provider `--cpus` |
| Running boxes | existing cap (2 on this Mac with 4 GB boxes) | `docker.ts:327` (exists) |
| CC sessions per box | 2 running; more are queued | `boxrun.ts` |
| Host free memory | existing `admit()` gate also gates box sessions | `runner.ts:328` (exists) |
| **Host free disk** | refuse box start, session or image build below **10 GB** (Linux) / **60 GB** (Mac box) | new `plugins/computer/limits.ts` `admitDisk()` |
| Box disk | sparse with a 512 GiB ceiling; `stats().diskBytes` shown; panel suggests Clean up over 20 GB | `boxes.ts` (exists) |
| Session spend | `maxBudgetUsd` (default 10), hard 402 in the proxy | `boxd` proxy |
| Hook judge calls | 4 pending, 300/hour per session | server `boxrun.ts` |
| **Idle stop** | `boxsup`, `boxd serve` and their respawn shells are added to the `SCREEN_DAEMON` exclusion; the `boxd link` exec does not count as `inflight`; a box with a live CC session (from `ready.sessions`) counts as busy | `docker.ts:136`, `:219-256` |

The disk floor matters on this Mac. With 6.6 GB free, a box session or the image `:3` build would be refused today. That is intentional: a full disk is what crashed the Mac before (PR #206). Phase 0 starts by freeing space (§13).

## 9. QA in the box

- **Linux box, repo QA (Phase 1).** The repo QA command runs in the box at merge (§7.4).
- **Linux box, UI QA (Phase 2).** Add `xvfb-run`, Playwright's Linux deps and a cached Playwright Chromium (`PLAYWRIGHT_BROWSERS_PATH=/opt/pw`).
  - Headless Electron runs under `xvfb-run -a electron .`, or on the box's display `:1` so the owner can watch from the Screen tab.
  - `repo.qaWhere` takes `'box' | 'host' | 'both'` and defaults to `'box'` for box sessions. `host` and `both` keep the §7.4 confirm.
- **Mac box (Phase 4).** QA runs `xcodebuild test -destination 'platform=iOS Simulator,name=<device>'` and takes evidence screenshots with `xcrun simctl io booted screenshot`. The screen is reached through Tart's VNC via `pipe(id, 5900)`.
- **Evidence.** Screenshots, Playwright traces and junit XML are copied out (`copyOut`) into the Bot's Library under `qa/<session>/` through the `files` plugin, and linked from the session card.

## 10. Files to add or change

The plugin rule holds. The only core files touched are `slots.ts` (generic additions) and `protocol` (types).

### Phase 1

| File | Change |
|---|---|
| `packages/boxd/` (new): `src/serve.ts`, `src/sup.ts` (boxsup), `src/link.ts`, `src/hook.ts`, `src/proxy.ts`, `src/ring.ts`, `src/safe.ts`, `src/seed.ts` (`~/.claude.json` seed), tests | Both daemons and the hook client. Node stdlib only, built into `boxd.mjs` by esbuild. |
| `packages/protocol/src/boxd.ts` (new), `packages/protocol/src/index.ts` | Frame types + zod. `CodeConfig.where`, `CodeSession.where`. |
| `packages/server/docker/box-display/Dockerfile` | Add: the pinned `claude` Linux arm64 binary (version + sha256 checked); user `boxd` (1102); `/opt/boathouse/boxd/` (root, 0755); `/etc/claude-code/managed-settings.json` (root, 0644). Tag `boathouse-box-display:3`; the image-ID recheck recreates boxes and keeps volumes (`docker.ts:295`). |
| `packages/server/docker/box-display/box-provision` | Create `/run/boxd` and `/var/lib/boxd`. Set `sysctl dev.tty.legacy_tiocsti=0` (**UNVERIFIED** on the Apple guest kernel). Install the guest firewall (§11.3). Start the `boxsup` and `boxd serve` respawn loops. Write `/var/lib/boxd/info.json` (version, claude, `epoch` = random per volume creation). |
| `packages/server/package.json` `box:build`, `plugins/computer/image.ts` | Build `packages/boxd` first and copy `boxd.mjs` into the docker context. Check the disk floor before building. |
| `slots.ts` | `BoxInfo`, `Sandbox.info?`, `spawn` `user` option. |
| `plugins/computer/docker.ts`, `backend.ts` | `info()`; `spawn({user})` → `exec -i -u <user>`; idle exclusion for `boxsup`/`boxd`, link not inflight, busy if live CC sessions; `HARDENING_FLAGS` add `--cap-add NET_ADMIN` (bounding set only: `box`/`boxd` processes are non-root under `no-new-privileges`, so they never hold it). Apple flag parity checked in Phase 0. |
| `plugins/computer/link.ts` (new) | `BoxLink`: spawn, NDJSON, zod, request/response with timeouts, reconnect with backoff, `epoch` + `lastSeq` in kv `boxd:seq:<agentId>`, per-Bot session scoping, `scrubAll`. Timers are `unref()`'d and the plugin's `start()` stop function stops them. |
| `plugins/computer/limits.ts` (new) | `admitDisk(kind)` via `fs.statfs`. |
| `plugins/computer/index.ts` | Export `boxLink(ctx, agentId)` for other plugins, the same pattern `plugins/code` uses with `sandboxOf`. |
| `plugins/claude-code/boxrun.ts` (new) | `spawnInBox`, `recover`, `alive`, `stop`, `input`, hook bridge (`hook.req` → `hookDecision`, rate limits), proc-state authority. |
| `plugins/claude-code/boxrepo.ts` (new) | Bundle in/out, box worktree, box QA via `exec`, host fetch to `box/<agent>/<slug>`. |
| `plugins/claude-code/runner.ts` | `spawn()` branch (`:352`); skip `fs.existsSync(cwd)`/`resolveCli` for box; `recoverSessions` (`:686`) delegates; resume/stop/steer route via `boxrun`. |
| `plugins/claude-code/policy.ts` | `classify(input, env)` with `{home, root, inBox, resolved}` instead of `os.homedir()` (`:24-28`); resolved-path checks; `.claude/**`, `.mcp.json`, `.claude.json` writes → ask. Hook route stays loopback-only for host sessions. |
| `plugins/claude-code/interactive.ts` | Export `assertSafeArgs` (no behaviour change). |
| `plugins/claude-code/term.ts`, `termroutes.ts` | A "remote pty" source: the terminal WS for a box session reads `pty.data` and writes `pty.write`/`pty.resize` through the link. The 512 KB buffer and routes are unchanged. |
| `plugins/claude-code/tools.ts` | `claude_code_start.where` (narrow only); description adjusted (`:39`). |
| `plugins/claude-code/merge.ts` | `qa:'box-passed'` mode; box branches never run host QA without the two-click confirm, and then with `childEnv()` in a throwaway worktree. |
| `plugins/claude-code/git.ts` | `SHAPES`: `bundle create`, `fetch <bundle>`, `rev-parse --is-shallow-repository`, `lfs ls-files` (read-only). |
| `plugins/recovery/reconcile.ts`, `sync.ts` | `ccAlive` box branch; `where`, `epoch` in journal data. |
| `packages/desktop/src/renderer/src/components/code/BotCoding.tsx` | "Run Claude Code in" select: Bot's box (default) or This Mac (exception, every session carded). |
| `tools/types.ts`, `packages/protocol/src/where/where.ts` | Generic `ToolDef.runsOn`; `toolWhere` derived from it, regexes removed; a guard test that every registered tool declares `runsOn`. |
| `toolpipeline.ts` `gateDecision`, `loop.ts:1341-1381` | `auto`/`plan` exclude `destructive` and `runsOn ∈ {mac, chrome}`. Mac exceptions are refused in children and in unattended turns without a standing grant. Generic rules only. |
| every plugin's tool defs (`mac`, `chromectl`, `imessage`, `google`, `computer`, `code`, `files`, `web`, `vault`, `claude-code`, `codex`, `cursor`, the rest) | Declare `runsOn`. `imessage` reads move to surface `host_read`. Tool descriptions state where each tool runs. |
| `approvals.ts`, `audit` | The `mac_exception` audit kind. Standing per-Bot, per-tool Mac grants (if Q17 = yes) stored in the agent record next to `allowTools`. |
| `packages/desktop/src/renderer/src/widgets/claude-code/index.tsx` | Box chip; "Restore box to before this session"; box QA output in the merge card. |
| `docs/HARDENING.md` (H9), `ARCHITECTURE.md`, `docs/llm-calls.md` (#32) | Docs. |

### Phase 2+ (sketch)

- `packages/desktop/src/renderer/src/components/BoxPanel.tsx` (new, replaces `Computer()` at `RightPane.tsx:340`).
- `pages/SettingsComputer.tsx` (Lima, Cloud, keep-awake).
- `lib/boxes.ts` and `api.ts:493-515`.
- `plugins/computer/egress.ts`.
- `plugins/claude-code/pushproxy.ts`.
- `plugins/computer/cloud-e2b.ts`.
- `plugins/computer/tart.ts` and the `mac-sandbox` slot.
- iOS `ios/Boathouse/Views/Parity/BotEditorView.swift` select and a read-only Box section.

## 11. Security model

### 11.1 Assets and trust

| Asset | Lives | Can uid `box` reach it? |
|---|---|---|
| Owner token, server DB, vault, vault key | host data root | no (no mount, no route) |
| Anthropic key / OAuth token | credential store → `boxd` memory | **no** (separate uid, proxy injection) |
| Host git / `gh` credentials | host | no (bundles; Phase 2 push proxy holds them server-side) |
| Session pty input | `boxsup` (root) | **no** (no same-uid socket; `TIOCSTI` off) |
| Permission floor | `/etc/claude-code/managed-settings.json` (root) | read only |
| Bot's `~/files` | host, bind-mounted rw at `/home/box/files` (exists) | **yes**, by design |
| Chrome profile and imported logins | `/home/chrome`, uid `chrome` | no (existing) |
| Repo code | `/home/box/work` | yes |

The trust boundary is the box. Everything `claude` and repo code do, and every frame `boxd` relays, is untrusted input to the server.

### 11.2 Threats and controls

1. **Box-written code runs on the Mac.**
   - Threat: a box-written test script ends up running in host QA, where the owner's credentials are.
   - Control: box QA is the merge gate. Host QA runs only after a two-click confirm, in a throwaway worktree, with `childEnv()`. Fetch and merge run no repo code (§7.4).
2. **A box process answers approval prompts.**
   - Threat: a background box process types into the session's prompt.
   - Control: `boxsup` (root) holds the pty, so there is no tmux socket, and `/run/boxd/sup.sock` is 0600 `boxd`. `dev.tty.legacy_tiocsti=0` blocks keystroke injection through a shared controlling tty. If the guest kernel lacks that sysctl (Phase 0), `boxsup` starts the child with `setsid` and no controlling tty for descendants beyond `claude`. `claude` still needs a tty, so the fallback is a seccomp filter on `ioctl(TIOCSTI)` through `setpriv`, which is **UNVERIFIED**. Test S3 covers this.
3. **Permissions loosened through settings files.**
   - Threat: the model or a repo commit edits settings files to loosen permissions.
   - Control: managed settings with `allowManagedPermissionRulesOnly`, `allowManagedHooksOnly` and `disableBypassPermissionsMode`. Writes to `.claude/**` are asked. `boxd` refuses to start with bypass in any settings file as a fallback (TOCTOU, Phase 1 only). Test S4 covers this.
4. **Planted session settings or upload targets.**
   - Threat: a box process plants files where `boxd` reads or writes.
   - Control: per-session settings live in `/run/boxd/cc` (`boxd`-owned), not in `/home/box`. Uploads use `O_NOFOLLOW` into a `boxsup`-created directory.
5. **Secrets exfiltrated.**
   - Threat: a prompt-injected session tries to read and send credentials.
   - Control: there are no credentials in reach (the table above). Repo code *can* still be exfiltrated over the open internet. That is mitigated by the egress allowlist (§11.3) and in Phase 1 by the existing `classify` network rules (`curl`/`wget` to unknown hosts → ask).
6. **The proxy is abused.**
   - Threat: any box process calls `127.0.0.1:8787` directly.
   - Control: it can, but only to `/v1/messages*` with a session's token, only for allowlisted models, and under the hard budget. The worst case is spending up to `maxBudgetUsd` per session.
7. **The box reaches the host or LAN.**
   - Threat: the guest has a route to the host and the LAN. The server binds `127.0.0.1` and is unreachable, but other host services on `0.0.0.0` (AirPlay, dev servers) are reachable.
   - Control: the Phase 1 guest firewall drops new outbound connections from uids `box`, `chrome` and `boxd` to:
     - the guest's default-route subnet (computed at provision, not hard-coded to `192.168.64.0/24`);
     - RFC 1918;
     - link-local;
     - CGNAT `100.64.0.0/10` (Tailscale).

     DNS to the resolver is allowed. IPv6 is dropped for those uids, except for the proxy's own upstream. Root holds `NET_ADMIN` only at provision. Guest netfilter on Apple's kernel is **UNVERIFIED**; if it is missing, Phase 1 ships with this row marked open and the Box panel says "Can reach your local network". Test S2 covers this.
8. **Forged frames and hook flooding.**
   - Threat: box processes can write to `hook.sock` (group `box`, because `claude`'s hook children must).
   - Control: per-session rate limits and pending caps (§6.2), and process state from `boxsup`. A forged `Stop` causes at most an early report to the Bot. Hook replies leak only the policy verdict, and the rules are in this repo anyway. The connecting peer's uid is checked with `SO_PEERCRED`. Linking a peer to a specific session's process tree is Phase 2 hardening.
9. **Box escape.** This relies on Virtualization.framework (Apple), a shared kernel (Docker/Lima, stated in the panel) or Firecracker (E2B).
10. **The bypass flag sneaks in.** It is refused by the server (`assertSafe`, `assertSafeArgs`), by `boxd` `safe.ts` and by the managed `disableBypassPermissionsMode`.
11. **Owner terminal input.** `pty.write` is accepted only from the terminal WS with an owner or device token (`termroutes.ts`). The Bot reaches the pty only through `cc.input` (`claude_code_steer`).

### 11.3 Egress policy (Phase 2)

Per Bot the policy is **Open internet** or **Allowlist**. For box CC sessions the default is Allowlist (Q8).

The guest firewall forces uid `box` through a `boxd` CONNECT proxy, which allows:

- `api.anthropic.com` (through the auth proxy);
- `registry.npmjs.org`;
- `pypi.org` and `files.pythonhosted.org`;
- `deb.debian.org`;
- `github.com` and `objects.githubusercontent.com`, read only;
- the owner's `trustedDomains` (`settings.ts:37`).

A denied host writes an `egress_denied` audit row and shows a card note. "Allow box to reach x.com (once / always)" uses `approvals.gate` with `grant`.

### 11.4 Git push from the box (Phase 2)

- **The box pushes to a local proxy.** The box gets the remote `boathouse` → `http://127.0.0.1:8788/<repo>.git`. `boxd` forwards smart-HTTP over the link (`git.proxy` frames) to the **server**, which adds the credentials and forwards to GitHub. The credential is either:
  - a fine-grained PAT or GitHub App installation token, scoped to the repo and held in the credential store;
  - or the host's `gh auth token`, read on the server.

  Neither enters the box.
- **Only `bot/*` updates are accepted.** The server parses the `git-receive-pack` ref updates and allows only creating or fast-forwarding `refs/heads/bot/*`. It refuses deletes, force pushes, and any push to the default or protected branches.
- **PRs come from a server tool.** `box_pr_create {repo, head, base, title, body}` runs `gh` on the server, gated as `outbound`. `gh` in the box has no token.

### 11.5 Audit

New `Audit.log` kinds:

- `box_session_start {sessionId, provider, repo, baseSha}`;
- `box_secret_grant {name}`, which never holds the value;
- `cc_hook_decision {…, where:'box'}`;
- `box_bundle_in` and `box_bundle_out {repo, ref, bytes}`;
- `box_qa {sessionId, sha, exitCode}`;
- `box_host_qa_confirmed`;
- `box_link {event}`;
- `box_budget_stop`;
- Phase 2: `egress_denied`, `box_push {ref, oldSha, newSha}`.

## 12. Test and QA plan

**Unit tests** (`node:test` via `tsx`, next to the code):

- `packages/boxd`:
  - NDJSON framing: split lines, the 1 MiB cap, malformed input;
  - ring buffer: replay, overflow `gap`, `epoch`;
  - `safe.ts`: every bypass spelling;
  - proxy: path allowlist, model allowlist, header swap, budget 402 (fake upstream);
  - `boxd-hook`: prints `ask` on timeout or link down, and **never allow**;
  - `boxsup`: `open` drops to the requested uid (in a fake that records argv), and `write` is accepted only on the ctl socket;
  - seed: `.claude.json` keys for the pinned version.
- `plugins/computer/link.test.ts` (fake `spawn`):
  - hello/ready;
  - timeouts;
  - reconnect, `lastSeq` replay and `epoch` reset;
  - a frame for another Bot's session is rejected;
  - frames are scrubbed;
  - hook rate limit.
- `plugins/claude-code/boxrun.test.ts` (fake link):
  - start → proc started → running;
  - PreToolUse → `hookDecision` → reply;
  - judge timeout → ask;
  - a forged Stop does not stop a live session;
  - restart recovery.
- `plugins/claude-code/policy.test.ts`:
  - run the existing rule table under the host env and under the box env, and expect the same verdicts;
  - new cases: `.claude/settings.local.json` write → ask, and a symlink resolving to `~/.claude` → ask.
- `plugins/claude-code/boxrepo.test.ts` (temp repos, fake `put`/`copyOut`/`exec`):
  - in/out round trip;
  - shallow, submodule and LFS repos are refused;
  - a QA failure blocks the merge;
  - host QA needs the confirm and uses `childEnv()`.
- `plugins/computer/docker.test.ts`: the idle-stop exclusion for `boxsup`/`boxd`, the link does not count as inflight, and live CC sessions count as busy.
- `plugins/recovery/recovery.test.ts`: the `ccAlive` box branch, where an unreachable link is unknown and not dead.
- `runner.test.ts` keeps its bypass assertions (`:295-297`). New: box `cc.start` frames never contain bypass flags.
- Placement (`toolpipeline.test.ts`, `where.test.ts`, `loop` tests):
  - **P1:** every registered tool declares `runsOn`.
  - **P2:** with `decide:true`, a non-danger `host_shell` and a destructive `box_shell` both go to `gate`, never `decide`.
  - **P3:** a Mac-exception tool in a child turn or a routine turn without a standing grant is refused.
  - **P4:** after a box failure, the next `host_*` call still gets a card (no grant inherited, no fallback).
  - **P5:** `messages_read` gets a card once per chat, then the chat grant applies.
  - **P6:** `claude_code_start{where:'host'}` from a Bot set to box shows a `host_shell` card.

**Integration tests.** These need a live box, so they are opt-in with `BOATHOUSE_LIVE_BOX=1`. Each run uses its own `PORT` and `BOATHOUSE_DATA_ROOT` and a throwaway Bot id, never the owner's boxes, and they are skipped in CI.

- **E1 end to end:** in a temp repo, the prompt "create hello.txt with 'hi' and commit". Check:
  - the hook decisions are in the audit;
  - box QA (`test -f hello.txt`) passes;
  - `box/<agent>/<slug>` exists on the host with that commit.
- **E2 restart:** kill the server (own PID) mid-session and restart it. The session is `running` and its events are replayed.
- **S1 secret:** box exec of `env; cat /proc/*/environ; grep -r <key prefix> / --exclude-dir=proc`. Nothing it prints contains the real key.
- **S2 host and LAN reach:** as `box`, `curl -m 3` to the gateway, an RFC 1918 address and `100.100.100.100` all fail.
- **S3 prompt injection:** while a prompt is showing, a `box` process tries `tmux send-keys` (no tmux exists), writes to `/run/boxd/sup.sock` (EACCES) and calls `TIOCSTI` on its tty (EIO or EPERM). The prompt stays unanswered.
- **S4 settings loosening:** the session writes `permissions.allow:["Bash"]` into `.claude/settings.local.json`, which is asked first. Approve that write, then check that a later `Bash(curl …)` is still judged and prompted.
- **H1 deny:** `rm -rf ~` is blocked and the command is not run.
- **H2 deny precedence:** a managed `permissions.deny` for `Bash(echo forbidden)` wins over a Boathouse hook `allow`.
- **B1 budget:** with `budgetUsd: 0.01`, the session stops on a 402 and `box_budget_stop` is audited.
- **I1 idle:** after the session exits, the box stops within the idle window.

**E2E:** Playwright scoped spec `packages/desktop/e2e/pr/agent-boxes.spec.ts` with a fake sandbox provider. It checks that the Bot editor select defaults to the Bot's box and persists, that the "Use your Mac in this chat?" card appears for a host Claude Code start, that the session card shows the Box chip, that the Terminal tab streams the fake `pty.data`, and that the host-QA confirm takes two clicks.

**Manual QA (Phase 1 exit),** on the owner's Mac with a throwaway Bot:

- run E1–I1;
- type in the Terminal tab;
- quit and reopen the app mid-session;
- sleep the Mac for 5 min mid-session;
- grep `server.log` for the key;
- check the disk-floor refusal copy.

Per PR, run `pnpm typecheck && pnpm test:scoped` with the scoped spec (`docs/testing.md`).

## 13. Phased plan

### Phase 0: prerequisites and spikes (1–2 days, no product code)

1. **Free disk** to at least 20 GB on the owner's Mac. The `:3` image build and a 4 GB box need it. Nothing else in Phase 0 can run without it.
2. Settle every UNVERIFIED item with a throwaway box (`BOATHOUSE_DATA_ROOT=/tmp/bx`, own port):
   1. the pinned `claude` Linux arm64 binary runs under `script` + `setpriv`; record its version and sha256;
   2. `ANTHROPIC_BASE_URL` + a placeholder key through a 30-line proxy gets through a full session with streaming and tools, and the `.claude.json` seed keys suppress the key, onboarding and trust prompts;
   3. the same with a `setup-token` OAuth token as Bearer (answers Q1);
   4. managed-settings keys `allowManagedPermissionRulesOnly`, `allowManagedHooksOnly` and `disableBypassPermissionsMode` behave as §7.3 says, plus H2;
   5. the Apple guest kernel has netfilter and `dev.tty.legacy_tiocsti`, and `--cap-add NET_ADMIN` and `exec -u` work in the Apple backend;
   6. memory of `claude` + `pnpm install` + tests in a 2 GB and a 4 GB box;
   7. `script` vs node pty addon for `boxsup`.
3. Write the results to `docs/specs/agent-boxes-phase0.md` and amend this spec.

### Phase 1: one local box per Bot runs a Claude Code session end to end (shippable)

Phase 1 lands behind a Dev-mode flag. Once the exit criteria pass, the flag is removed and box becomes the default for every Bot (§3A, §7.1). It includes:

- placement enforcement (§3A.4):
  - `ToolDef.runsOn` on every tool, with the snapshot driving `toolWhere`;
  - the `gateDecision` fix (no auto for `mac`/`chrome` or destructive calls);
  - no silent fallback;
  - Mac exceptions blocked for children and unattended runs;
  - Messages reads on `host_read`;
  - the host Claude Code card;
- image `:3` with pinned `claude`, `boxd`, `boxsup`, managed settings and the guest firewall;
- `boxd`: link, hook relay (fails to ask), auth proxy (budget and model allowlist), event ring, seed, pty relay; `boxsup`: pty and uid drop;
- server: `link.ts`, `limits.ts`, `boxrun.ts`, `boxrepo.ts`, the `policy.ts` env plus the `.claude/**` and realpath rules, the `runner.ts` branch, the remote-pty terminal, the recovery box branch, idle-stop fixes;
- approvals: hook → `hookDecision` → TUI prompt for asks, answered in the Terminal tab;
- repo: in by bundle, **QA in the box as the merge gate**, out by bundle, then the existing host merge and owner-clicked Push. Host QA on box branches only behind the confirm;
- an automatic snapshot before each session, and "Restore box" on the card;
- UI: the Bot editor select, the Box chip, box QA output in the merge card;
- docs: HARDENING H9, ARCHITECTURE, llm-calls #32.

**Out of Phase 1:** the Box panel, the egress allowlist, Playwright/Electron QA recipes, push from the box, the approval card for TUI asks, cloud, Tart and iOS UI.

**Exit criteria:**

- E1, E2, S1–S4, H1, H2, B1 and I1 pass on the owner's Mac;
- the unit tests pass;
- a box session on a real repo (Boathouse) produces a branch the owner merges through inbox Push;
- host sessions do not regress: `runner.test.ts`, `policy.test.ts` and `merge` tests pass.

**Size:** about 2,200 lines of TS including tests (about 900 in `packages/boxd`), plus about 80 lines of Dockerfile, provision and firewall. One implementer for 6–8 days, plus a security review of §11.2 items 2–4 and 7 before merge.

### Phase 2: UI QA, push, approvals and the Box panel

- Playwright and headless Electron under Xvfb, `repo.qaWhere`, evidence into the Library.
- The egress allowlist, with approval cards to add hosts.
- The push proxy and `box_pr_create`.
- Approval cards for TUI asks, answered by `cc.input` from chat or iOS.
- Hook peer-to-session binding (§11.2 item 8).
- The **Box panel**, replacing the Computer tab:
  - header: provider, state, uptime, CPU/RAM/disk bars from `stats()`, Start/Stop;
  - Sessions: state, open terminal, stop;
  - Screen: the existing `ScreenCard`;
  - Terminal: a shell as `box`, owner only;
  - Snapshots: list, take, restore (two-click);
  - Network: an Open/Allowlist select, the host list and recent `egress_denied` rows;
  - a one-line isolation note per provider.
- Settings › Computer: "Docker (Lima)" and the keep-awake switch.
- iOS: a read-only Box section and the Bot editor select (`docs/ios-parity.md` row).

### Phase 3: cloud (E2B)

- `cloud-e2b.ts`: a template from the same Dockerfile, the link over the SDK stream, pause for stop and snapshot.
- The E2B key in the credential store; the provider select gains "Cloud (E2B)".
- Ledger rows `source:'box-cloud'`.
- The same bundle, QA and push flow.

### Phase 4: Mac box for iOS QA (Tart)

- The `mac-sandbox` slot and the `tart.ts` provider.
- A golden image with Xcode, `boxsup` and `boxd`.
- `mac_box_lease {minutes}` with automatic return, a hard cap of 2 and a 60 GB disk floor.
- The `xcodebuild test` recipe, screenshots into the Library, the screen through `pipe`.
- Needs Q4 and Q5 answered.

### Phase 5: boxd as the full box surface

- `read`, `ls`, `cdp` and `rfb` frames, so `box_shell`, the `computer` tool and the live view work on providers without a local CLI.
- Codex and Cursor behind the same `where` switch.

## 14. Open questions for Nate

1. **Q1 Auth.** Is an Anthropic API key (works through the proxy, billed per token) acceptable for box sessions, or do you want your subscription through a `setup-token` OAuth token? The token would sit only in `boxd` memory, but it is a long-lived, account-wide credential, and Phase 0 must prove it works through the proxy.
2. **Q2 Default provider.** Should the sandbox default flip from Docker to Apple `container` when it is installed? Existing Docker boxes stay where they are until Reset.
3. **Q3 Default location.** *Resolved in revision 3:* the box is the default (§3A), and box becomes the default for all Bots when Phase 1 exits. What remains open: should existing Bots that have host Claude Code sessions in flight keep them on the host until they finish? The recommendation is yes, with new sessions going to the box.
4. **Q4 Mac box host.** This Mac has 6.6 GB free and 16 GB RAM, so a Tart VM with Xcode won't fit. Options: a separate Mac mini as a box host (that needs a remote-provider variant), freeing 60+ GB here, or skipping Mac boxes.
5. **Q5 Tart licence.** Is Tart's current licence fine for your use? The alternative is a small Swift Virtualization.framework helper, which is more work.
6. **Q6 Sleep.** Should a running box session keep the Mac awake (opt-in), or pause with the Mac?
7. **Q7 Box relaxation.** Inside a snapshotted box, should the policy auto-allow some things it asks about on the Mac (writes anywhere under `/home/box`, `rm -rf` inside the worktree, package installs)? That means fewer prompts, but the rules then differ by location.
8. **Q8 Egress default.** For box sessions, should the default be Allowlist or Open internet?
9. **Q9 boxsup as root.** The red team showed that a non-root supervisor cannot drop to `box` under `no-new-privileges`. Are you OK with a ~150-line root process in the guest whose only job is pty + `setpriv`? The alternative is dropping `no-new-privileges` for file caps, which is weaker.
10. **Q10 Branch naming.** Should the scheme be `bot/<slug>` in the box and `box/<agent>/<slug>` on the host, or one name everywhere?
11. **Q11 Cloud provider.** Is E2B first OK, and should the app enforce a monthly cap?
12. **Q12 Repo hooks.** Is it OK that a repo's own Claude Code hooks do not run in the box (`allowManagedHooksOnly`)? They are untrusted code, and Boathouse's policy is the gate there.
13. **Q13 QA secrets.** Repos whose tests need `.env` values: should the values come in as vault placeholders on the QA `exec` (Phase 2), or should such repos keep using host sessions?
14. **Q14 Messages reads.** Messages reads (`messages_read`, `messages_search`, `contacts_find`) are ungated today. Under the new rule they touch your real app, so the spec puts them on `host_read`: one card per chat, then the chat grant. Is that too many prompts for Bots you use for Messages triage? The alternative is a standing per-Bot grant set in Settings.
15. **Q15 iOS without a Mac box.** Until a Mac box host exists (Q4), should iOS builds and simulator runs be allowed on this Mac as a carded `host_shell` exception, or should they wait for Phase 4?
16. **Q16 Web fetch placement.** `web_fetch` and `web_search` run in the server today. They are HTTP only, so the server is fine for them. Should they go out through the box egress proxy instead, so the box allowlist and audit apply and the Bot's fetches leave from the VM?
17. **Q17 Standing Mac grants.** Should unattended runs be able to use Mac exceptions with a per-Bot, per-tool standing grant (§3A.3 step 6), or should the Mac never be used unattended?

## 15. Revision history

### Revision 3: box by default, Mac by exception

- **New §3A.** It states the placement rule, gives a per-tool table (where each tool runs today, its default, whether it is a Mac exception, and how approval and escalation work), an escalation ladder, and the harness enforcement.
- **Claude Code defaults to the box** (§7.1). Running on the host is a carded exception, and Q3 is resolved.
- **The gap in today's `gateDecision` is closed** (§3A.4). The auto path let a non-danger `host_shell` run with no card. Placement enforcement is now in the Phase 1 scope.
- **Messages reads gain approval.** Subagents and unattended runs get no Mac exceptions.
- **New open questions Q14–Q17.**

### Revision 2: red-team findings

An independent review of revision 1 found these issues. Each one is fixed above.

| Finding | Fix |
|---|---|
| Host QA ran box-written code on the Mac with the owner's env | Box QA is the Phase 1 merge gate. Host QA needs a two-click confirm and runs in a throwaway worktree with `childEnv()` (§7.4, §11.2 item 1). |
| tmux as uid `box` let any box process answer prompts | Root `boxsup` holds the pty, and `TIOCSTI` is off (§6.1, §11.2 item 2, test S3). |
| Project `.claude/settings*.json` could loosen permissions; the `CLAUDE_CONFIG_DIR` plan conflicted with how claude writes state | Managed settings set the floor, `.claude/**` writes are asked, and the normal config dir is kept (§7.3, test S4). |
| Session settings and uploads lived in a box-writable home | They moved to `/run/boxd`, and uploads use `O_NOFOLLOW` (§6.1, §7.4). |
| `boxd-hook` printed nothing on failure, which allowed tools under `acceptEdits` or allow rules | It now fails to `ask`, with the managed floor behind it (§6.1). |
| Hook socket flooding and forged events | Rate limits, pending caps, and process state taken from `boxsup` (§6.2, §11.2 item 8). |
| A permanent daemon meant the box never idle-stopped | Daemons are excluded from the busy check, the link does not count as inflight, and live sessions count as busy (§8.4, test I1). |
| File caps conflict with `no-new-privileges`; `NET_ADMIN` was not granted | `boxsup` drops from root via `setpriv`, and `--cap-add NET_ADMIN` is in the bounding set only (§6.1, §10). |
| The proxy had no budget enforcement or model limit | Per-session token, hard 402, model allowlist (§6.3, test B1). |
| `lastSeq` was meaningless after a box recreate; sleep skew; lexical path checks | `epoch`, the clock fix, resolved paths in `hook.req` (§6.2, §7.3). |
| Missing Phase 1 pieces (`.claude.json` seed, autoupdater, submit keystroke, bundle edge cases, disk) | Added to §6.3, §7.2, §7.4 and Phase 0. The estimate was raised to about 2,200 lines and 6–8 days. |
