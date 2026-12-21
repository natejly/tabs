# Bot computers in Tabs today (and what a Skydive-style controller would need)

Source: read-only checkout `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build, commit f1961cda9). Paths below are relative to `packages/server/src/plugins/computer/` unless they start with another package. There is no `app/CLAUDE.md` in this checkout; the repo rules are in the root `CLAUDE.md` and `ARCHITECTURE.md`.

Note on the name: "fredive" matches no project found so far. Candidates for the open-source Skydive work are Freefall, OpenSkydive, DeskDive and Opendive (see the task). Nothing below depends on which one is picked.

## 0. Repo rules that bound the design

- `CLAUDE.md:5-16`: core is only the chat loop and plumbing. Anything else is a plugin in `packages/server/src/plugins/<id>/`, wired through manifest hooks. Never add feature code or names to `http.ts`, `db.ts`, `prompt.ts`, `loop.ts`, `snapshot.ts`. If core lacks a hook, add a generic hook first.
- `CLAUDE.md:23-26`: owner app is on port 4000 with data in `~/.boathouse`; tests use their own PORT, `BOATHOUSE_DATA_ROOT`, `--user-data-dir`.
- `CLAUDE.md:28-30`: per-change QA is a scoped spec `packages/desktop/e2e/pr/<slug>.spec.ts` plus `pnpm typecheck && pnpm test:scoped`; no full suite per PR.
- A Skydive controller therefore belongs in a new plugin (or inside `plugins/computer`), not in `loop.ts` or `http.ts`.

## 1. Two different things are called "bot computer"

1. **Box (`plugins/computer`)**: a per-Bot Linux container with a real X display. This is the one with a screen, and the one Skydive would drive. `ARCHITECTURE.md:25` ("Bot computers ('boxes')").
2. **`plugins/botcomputer`**: a persistent home folder per Bot on the server, with a bubblewrap sandbox, budgets and a digest. No screen, no VM. `ARCHITECTURE.md:26`; sandbox is `bwrap` (`botcomputer/procs.ts:15,23`). Not relevant to screen control.
3. Separate again: `agent_desktop` (`desktop.ts:11`) drives the owner's real Mac through the pinned `agent-desktop` CLI via the daemon. It is not a VM and not a Bot computer, but it is the nearest existing example of "act on a real desktop" (its own TCC identity, approval gate, `haltDesktop`, `index.ts:117-118`).

## 2. VM / container technology, and platforms

- Abstraction: `ComputerBackend` in `backend.ts:15-27`, with `kind: 'docker' | 'apple-container'`. Docker-shaped argv goes in, and for Apple the CLI argv is translated (`backend.ts:75-98`: drops `--security-opt` and `--pids-limit`, upper-cases memory units).
- **Docker** (`dockerBackend`, `backend.ts:67-73`): default sandbox slot (`plugins/builtin.ts:94`, `sandbox: 'docker'`). A Linux container. On a Mac it needs a Docker runtime: the setup code recognises Colima, OrbStack and Docker Desktop (`runtime.ts:58-61,83-84,107-110`); Colima is started with 4-12 GB (`runtime.ts:69`). Docker CLI is searched on PATH plus Homebrew, OrbStack and Docker Desktop dirs (`backend.ts:33-35`).
- **Apple `container`** (`appleBackend`, `index.ts:91`): one lightweight Linux VM per container on Apple silicon, macOS 26+ (`docs/apple-container-eval.md:3-20`). Falls back to Docker off macOS (`runtime.ts:39`, `index.ts:91`). Status is "ready" only if the CLI is on PATH (`index.ts:93`).
- **Platforms**: macOS (Docker via Colima/OrbStack/Desktop, or Apple container) is the first-class path; Linux and Windows hosts use Docker (`index.ts:91` comment, `ARCHITECTURE.md:25`). The guest is always Linux (Debian bookworm, `docker/box-display/Dockerfile:3`); a Bot cannot get a macOS or Windows guest screen.
- **Image**: `docker/box-display/Dockerfile`, FROM `node:20-bookworm` pinned by digest (line 3). Packages: Xvfb, openbox, tint2 dock, chromium, x11vnc, xdotool, scrot, imagemagick, socat (lines 6-24). Built by `pnpm box:build` or in the app (`setup.ts`). Tag `boathouse-box-display:2`. No ffmpeg, no PulseAudio, no GStreamer, no WebRTC stack in the image.
- **Container shape** (`docker.ts:405`): `run -d --name boathouse-box-<id>`, volumes `/home/box` (Bot) and `/home/chrome` (browser profile, separate user), `--memory <n>g --cpus 2 --shm-size 512m --init`, plus `HARDENING_FLAGS` (`docker.ts:147-149`: no-new-privileges, pids-limit 512, drop NET_RAW and SYS_ADMIN). No `-p`: nothing is published on host ports.
- **Two users inside**: Bot shell runs as `box`; the screen and browser belong to `chrome` so the Bot cannot read browser logins (`docker-display.ts:62-63`, `slots.ts:isolated`).
- **Display**: `docker/box-display/box-display` starts `Xvfb :1 -screen 0 1280x800x24 -nolisten tcp -ac`, openbox, tint2, and `x11vnc -display :1 -localhost -rfbport 5900 -nopw -shared -forever -noxdamage` (box-display lines 11-18). Fixed 1280x800 (`docker-display.ts:8`).

## 3. How a Bot sees the screen (output path)

Two separate paths exist today, and neither is a continuous model-facing stream.

**Model path: one JPEG per look (screenshot-by-screenshot).**
- `computer` tool action `screenshot` (`tool.ts:240-248`) calls `shot()` (`tool.ts:92-107`) which calls `display.screenshot` (`docker-display.ts:125-132`): a `docker exec` running `scrot` then ImageMagick `convert -resize ... -quality 70 jpg:-`, base64 over stdout. Each call is a full container exec round trip; the backstop is 90 s (`docker-display.ts:15`).
- Returned to the model as an attached image (`c.attach`, `tool.ts:105`); a 320 px thumbnail is stored for the transcript (`tool.ts:25-26,99-104`).
- Every acting action waits `settleMs = 400` (`tool.ts:34`) then takes another screenshot (`tool.ts:267-273`). Page map (numbered DOM/AX elements) is added when Chromium is focused: `pagemap.ts`, `axtree.ts`, via CDP (`cdp.ts`, `tool.ts:110-134`).
- Step feedback and a "done with evidence" check compare observations (`feedback.ts`, `tool.ts:223-228`).

**Owner path: live RFB over WebSocket.**
- `view()` returns `{ kind: 'rfb', open: () => openPipe(id, 5900) }` (`docker-display.ts:140-142`). `openPipe` spawns `docker exec -i <box> socat - TCP:127.0.0.1:5900` (`docker-display.ts:83-102`), so VNC bytes ride a CLI pipe. For Apple the same via `container exec` (`docs/apple-container-eval.md`, Networking).
- Server endpoint `GET /api/agents/:id/display/ws` (`display.ts:196-225`, handler `proxy` at `display.ts:227`): bearer in the WebSocket subprotocol (never the URL, `display.ts:~205`), origin check, max 2 viewers (`display.ts:23`), 10 min idle close, ping/pong, 8 MB cap.
- Desktop renderer uses noVNC (`@novnc/novnc` 1.5.0, `packages/desktop/package.json:28`; loader at `packages/desktop/src/renderer/src/lib/screenLink.ts:32`; `viewOnly` toggled at `screenLink.ts:58`).
- Also `GET /api/agents/:id/display/frames` (`display.ts:159`): server-side multipart/x-mixed-replace JPEG stream built from repeated `screenshot` calls, 400 ms (fast, 800 px) or 2 s (slow, 480 px) gap, up to 30 frames (`display.ts:29-31`); used by phones. And `GET .../display/screenshot` (`display.ts:183`), one per second.
- No audio of any kind from the box.

## 4. How a Bot acts (input path)

- Tool call `computer` with `left_click`, `type`, `key`, `scroll`, `left_click_drag`, etc. (`ACTIONS`, `tool.ts:28`) is mapped by `toDisplayAction` (`tool.ts:44-70`) to a `DisplayAction` (`slots.ts:31-36`).
- `display.input` turns it into xdotool argv (`xdotoolArgs`, `docker-display.ts:27-48`: `mousemove ... click --repeat n --delay 60`, `type --delay 12 --clearmodifiers -- text`, `key`, wheel as button 4-7) and runs `docker exec <box> env DISPLAY=:1 xdotool ...` (`docker-display.ts:133-138`). One container exec per action. No keydown/keyup, no pointer-move stream, no touch or hold: a drag is a fixed mousedown, move, mouseup sequence.
- Text is one argv element after `--`, never shell-interpolated; typed text is capped at 2000 chars (`docker-display.ts:13,40`). Coordinates are integer-checked against 1280x800 (`docker-display.ts:24`).
- Per-turn cap of 60 acting actions (`tool.ts:14,211-216`); waits capped at 10 s (`tool.ts:15`).
- Gates: the `computer` tool declares `surface: 'computer'` for anything but looks (`tool.ts:165`), so each action goes through the approval gate; login, payment and send clicks are detected from the browser DOM and forced to ask (`tool.ts:167-183`, `password.ts`); `gateWhenTainted: true` (`tool.ts:184`); typed text is redacted in audit (`tool.ts:186`); `untrusted: ['computer','agent_desktop']` taints the turn (`index.ts:81`). Every action is audited (`tool.ts:220`).
- Owner input: RFB client messages are filtered server-side (`rfb-filter.ts:1-8`): KeyEvent, PointerEvent and ClientCutText are dropped unless the owner holds control, and the filter fails closed on anything unrecognised. A device (phone) can only watch on the socket (`display.ts:226`); phones type via `POST .../display/input` (`display.ts:126-150`) which refuses typing into a focused password field (`display.ts:~140`).

## 5. Which models drive it, and through what code

- Default model: `claude-cli:claude-opus-5-5` (`packages/protocol/src/index.ts:48`). All Claude ids resolve to the `claude-cli` provider, the owner's Claude plan, run through the Claude CLI (`providers/models.ts:splitModel`, `providers/router.ts:25-35`).
- Router (`providers/router.ts`): picks the client by model prefix: `openai:` (ChatGPT login via `packages/siwc`, `plugins/chatgpt`), `local:` (OpenAI-compatible local server, `plugins/local`), `cursor:` / `grok:` (CLI chat clients registered by their plugins), everything else the Claude plan. The Claude plan client is `plugins/claude-plan/client.ts`; it spawns the `claude` CLI and serves Boathouse tools to it over a loopback Streamable-HTTP MCP server (`claude-plan/mcphost.ts:36-40`, started at `claude-plan/client.ts:340`). Tool results with images become MCP image parts (`mcphost.ts:mcpParts`), which is how a screenshot reaches Claude.
- **Only Claude drives the screen**: `computer` manifest `forProvider` (`index.ts:77`) gives the `computer` tool only to `anthropic` and `claude-cli`. Any other provider (OpenAI, local, Cursor, Grok) gets the shell tools, handoff and `agent_desktop`, with `shellWithoutComputer` (`tools.ts:29`). The tool is an ordinary function tool with its own schema, not Anthropic's native `computer_20xx` tool type (`index.ts:76`).
- OpenAI wire does support images in tool results (`providers/openai.ts:24-38`, `images: true` at line 16), so the gap for OpenAI is the `forProvider` filter, not the wire. A realtime (WebRTC/WebSocket audio-video) path does not exist: `providers/models.ts:144` explicitly skips `realtime`, `audio`, `computer-use` model ids when listing OpenAI models.

## 6. Plug points for a different controller

1. **`sandbox` slot** (`slots.ts:41-49,79-85`; ids in `packages/protocol/src/index.ts:2910`; defaults `plugins/builtin.ts:93-96`). A plugin offers a `Sandbox` with an optional `display: SandboxDisplay` and `pipe`. `SandboxDisplay` is exactly `{ size, status, ensure, screenshot, input, view }`. `DisplayView` is already a union: `{kind:'rfb'}` or `{kind:'url', url, control?}` (`slots.ts:38-40`); `display.ts:~254` closes the viewer for any kind except `rfb` ("unsupported view"), so the `url` kind is declared but unimplemented in the owner viewer. A stream-based controller could return a `url` view (WebRTC/MJPEG page) once the viewer handles it.
2. **`browser` slot** (`slots.ts:CDP Browser`; `index.ts:94` provides `box`): `Browser.view?()` returns a `DisplayView`.
3. **Tool registration** (`index.ts:74`): a plugin adds a ToolDef (own schema, surface, approval, `present` card, `destructive`, `auditRedact`, `untrusted`, `halt`/`haltAgent` at `index.ts:117-118`). `forProvider` (`index.ts:77`, contract in `plugins/types.ts:52`) chooses tools per model provider: the right hook to expose a different tool to a realtime-capable model.
4. **Owner control state**: `controlFor(ctx)` (`control.ts:17-97`) is already a generic "who holds the screen" object: `start/stop`, `active`, `blocksBot`, `epoch`, grace period 10 s (`control.ts:5`), `waitHandoff` with a 30 min timeout (`control.ts:9`), notes returned to the Bot. A new controller should call `blocksBot` before every act, as `tool.ts:201,218` does.
5. **Model providers**: `providers/router.ts` `pick()` plus `plugins/` clients such as `chatgpt`, `local`, `cursor-cli`. A realtime provider would register a new `chat` client or a separate session manager; the router only handles request/response `stream()`, `review()`.
6. **MCP**: Boathouse is an MCP host for the Claude CLI (`claude-plan/mcphost.ts`) and an MCP client for external servers (`plugins/mcp/`: `servers.ts`, `stdio.ts`, `oauth.ts`; runtime `mcp:<id>` plugins registered in `plugins/registry.ts`, `ARCHITECTURE.md:47`). A Skydive-like controller could therefore be an external MCP server that a Bot connects to, with tools such as `screen_look` and `screen_act`, without any change to core. It would not get video, since MCP tool results are discrete.
7. **Coding-session MCP** (`plugins/code-mcp`, `ARCHITECTURE.md:46`): hands approved MCP servers to Claude Code and Codex sessions only, not to Bots.
8. **Display routes** are plugin routes (`index.ts:136-139`, `display.ts:80`); a new `GET /api/agents/:id/display/stream` fits the same pattern and auth (`ownerOrDevice`, `display.ts:~28`).
9. **Upgrades hook** (`index.ts:121`, `displayUpgrades`): the plugin already owns a WebSocket upgrade route with bearer-in-subprotocol auth and viewer limits; a second pattern can be added the same way.

## 7. Tests and fakes

- `computer-tool.test.ts` (550 lines): drives the `computer` tool against an in-memory fake sandbox (`useSandbox`, `sandbox.ts:14`), asserts the actions, screenshots, control blocking, password handling, action cap.
- `display.test.ts` (301 lines): spins a real HTTP server and `ws` client against a fake `DisplayStream`; covers the RFB filter, viewers, control, idle and ping.
- `rfb-filter.test.ts`, `docker-display.test.ts` (xdotool argv), `docker.test.ts` (376), `apple-container.test.ts` (186), `desktop.test.ts` (544, `agent_desktop`), `handoff.test.ts`, `setup.test.ts`, `pagemap.test.ts`, `axtree.test.ts`, `cdp.test.ts`, `clickprobe.test.ts`, `isolation.docker.test.ts`, `exposure.test.ts`, `view-image.test.ts`, `jobs.test.ts`.
- Real Docker: `docker.integration.test.ts` runs only with `BOATHOUSE_DOCKER_TESTS=1` (line 12). `isolation.docker.test.ts` likewise.
- **Fake providers**: `FakeClaude` and `FakeBox` in `packages/server/src/testutil.ts:22,71`; `createFakeClaude()` in `providers/fake.ts` (selected by `BOATHOUSE_FAKE_PROVIDER=1`, `main.ts:31`; scripted via `BOATHOUSE_FAKE_SCRIPT` JSON of `{match, tool, input}` or flow rounds, `fake.script.test.ts`). The fake model can be scripted to call the `computer` tool, so the loop-to-tool path is testable without a model. When sealed (`BOATHOUSE_FAKE_PROVIDER=1`), `findCli`/`spawnCli` refuse to run docker (`backend.ts:42,59`), so e2e never starts a container; `underTest()` skips runtime setup (`index.ts:106`).
- Desktop: `packages/desktop/src/test/screen.test.ts`, `screenLink.test.ts` (control state machine and RFB link).
- No test measures latency or frame rate of the screen path. No test of any realtime model.

## 8. Gaps a Skydive-style controller must fill

| Need | Today | Gap |
|---|---|---|
| Continuous screen stream out of the VM | Model gets one scrot+convert JPEG per `docker exec` (`docker-display.ts:125`); owner gets RFB tunnelled through `docker exec socat` (`docker-display.ts:83`); phones get polled JPEGs (`display.ts:159`) | No encoder in the guest (no ffmpeg/GStreamer in the Dockerfile), no frame timestamps, no keyframes, no stream a model server can consume. Need a capture-and-encode process in the image (x11grab/PipeWire to H.264/VP8 or MJPEG), and a transport that is not a per-call CLI pipe. Apple container has no published ports by design (`docs/apple-container-eval.md`), so the byte path must stay "server execs into the guest" or the design must change that rule |
| Low-latency input into the VM | One `docker exec xdotool` per action (about 100s of ms of CLI overhead each), no key down/up, no continuous pointer | Need a long-lived input agent in the guest (e.g. xdotool/uinput reader on a pipe or socket opened once with `openPipe`) taking pointer-move, button-down/up, key-down/up, scroll events. `openPipe` (`docker-display.ts:83`) is the existing primitive for a persistent byte pipe |
| Realtime model connection | Request/response `stream()` in `providers/router.ts`; Claude CLI behind MCP; OpenAI models filter excludes `realtime` (`providers/models.ts:144`) | No realtime client (WebRTC or WebSocket with video frames and audio), no session lifetime tied to a Bot turn, no cost/usage metering for streaming media (`plugins/usage`), no `forProvider` entry for such a provider. Claude cannot take a live video stream through the plan CLI, so a Skydive-class controller means a second model route next to `claude-cli` |
| Owner watches | Works: noVNC in the desktop app (`screenLink.ts`), Screen card, thumbnails, phone frames | The viewer assumes `kind: 'rfb'` only (`display.ts:~254`); the owner would watch the same X display but cannot see the model's pointer intent, nor a live caption of what the model is doing |
| Owner takes over | Works: explicit take control (`POST .../display/control`, `display.ts:97`), confirm dialog once per app session (`desktop/.../screen.ts` `stepControl`), Bot blocked (`control.blocksBot`), 10 s grace, note to Bot, `request_handoff` tool (`handoff.ts`) | A streaming controller must check `blocksBot`/`epoch` on every input event, not per tool call; needs a way to cancel in-flight output frames when the owner grabs the mouse (the existing `epoch()` drop, `tool.ts:94-103`, is per screenshot) |
| Owner stops | Stop box (`POST /api/agents/:id/box/stop`, `index.ts:175`), `halt()`/`haltAgent()` (`index.ts:117-118`), global Stop all | Nothing stops a live stream session or realtime socket yet; must hook `halt`, `haltAgent`, `onAgentDelete` (`index.ts:131`) and `closeViewers` |
| Safety gates | Per-action approval card, login/payment/send detection from the browser DOM (`password.ts`, `clickprobe`), password-field refusal, taint, audit | Skydive-style control is many events per second: per-action approval does not fit. Needs a session-level grant ("let it drive for N minutes on this Bot") with live detection and automatic fallback to ask-first on sensitive clicks, and an audit record of the session rather than every event. Also model screen text is untrusted input (prompt injection through the screen) |
| Resolution and scaling | Fixed 1280x800 (`docker-display.ts:8`, `box-display`) | Coordinate mapping for a model that sees a downscaled or cropped frame |
| Audio | None | PulseAudio or PipeWire in the image if the model should hear |
| Portability | Linux guest only, Docker or Apple container | A Mac or Windows guest is not available from this stack; Skydive on a host desktop already has `agent_desktop` as the precedent for the owner's real Mac |
| Tests | Fake sandbox, fake model, RFB filter tests | A fake frame source and fake realtime model; a latency budget test; a real-Docker test gated like `BOATHOUSE_DOCKER_TESTS` |

## 9. Suggested smallest first step (not built)

- Do not start with the realtime model. Start with the plumbing every candidate needs: (a) a persistent input pipe using `openPipe`, (b) a guest-side capture process publishing frames on a loopback socket reachable by `openPipe`, (c) a `display/stream` route behind `ownerOrDevice` that re-uses `controlFor` for takeover and stop. All three fit inside `plugins/computer` behind the existing `SandboxDisplay` interface plus one new optional method, with no core file edits.
- Then add a `forProvider` branch and a controller tool or MCP server for the chosen Skydive-style project, with a session-level approval.
