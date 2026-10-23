# Live view of the Bot's computer, and computer use in the box

Status: design, revised 2026-10-22 after the builder check (see "Decisions from the builder check"). **Build on `swarm-integration` (after `swarm/apps` is merged), not on `build` alone.** Builds on the capability-slots spec (`2026-10-22-capability-slots-design.md`, implemented: the Docker box is now the `sandbox:docker` provider in `plugins/computer/docker.ts`), the `computer` plugin (`plugins/computer`), the tool-policy/surface work in `2026-10-21-apps-google-mcp-design.md`, and the existing Computer tab in `RightPane.tsx`.

Size: large. Roughly 25-35 files and 3,500-5,000 lines including tests (Dockerfile and `docker.ts`/`docker-display.ts` additions, an RFB client filter, a `ws` proxy, the `computer` tool, image-result plumbing in `loop.ts`, protocol changes, the desktop Screen card). Plan on 5-7 tasks. This spec is **live view only**: iMessage, voice, triggers, Chrome import, vault, widgets, viewers/uploads and onboarding each have their own spec in this folder (`2026-10-22-*.md`) and are sized separately. Chrome import consumes the `browser` slot; this spec builds its real `box` provision (see "Browser handle for other plugins"), so this spec is built first.

## Why

Boathouse streams the Bot's VM screen into a Computer pane, so the owner can watch what the Bot is doing and step in. Our box is a headless shell container: the owner sees only tool-call text. A Bot that can browse and click inside its own box is also far more capable than one limited to `box_shell`, and watching it makes that safe to trust. The box is already sandboxed (no host mounts, no env, hardened flags), so this is the right place to give the Bot a screen.

## Goals

- A **display-capable box image**, built locally from a Dockerfile in the repo, with pinned versions.
- A **live view** in the desktop Computer tab: view-only by default, a **Take control** toggle for mouse and keyboard.
- A **`computer` tool** for the Bot (screenshot, click, type, key, scroll, move, drag, wait) via `xdotool` inside the box, using Anthropic's computer-use tool on Claude models.
- **Approvals** under a new `computer` surface, with the screenshot on the card.
- Sane resource use: nothing display-related runs until first needed, and the existing idle stop still applies.

## Non-goals

- Controlling the owner's real Mac screen (that is the `mac` plugin and the daemon, unchanged).
- Audio, clipboard sync, file drag-and-drop into the view, multi-monitor, resizable resolution.
- Recording or replay of sessions.
- Showing the view to anyone other than the owner (no sharing, no remote access beyond the existing server).
- Chrome profile import (`2026-10-22-chrome-import-design.md`). The box browser starts with an empty profile; that spec injects cookies through the `browser` slot's CDP handle built here. No host mounts, no copied profile.
- Saving screenshots to files or Outputs (that is the files work). Screenshots are transient; only a small thumbnail persists.
- Computer use on non-Claude providers (the tool is simply not offered; see Left to the builder).

## Anti-goals (a failure even if it works)

- The VNC (or Chromium DevTools) port reachable from anywhere but through the authenticated server. No published Docker ports, ever.
- A websocket that can reach any container other than the named Bot's box, or any port other than the display port.
- The Bot clicking through a consent screen, login, payment or "send" button without the owner seeing it first, in `needs-approval` mode.
- A runaway display stack burning CPU on an idle Bot.
- The owner's takeover input being mixed with the Bot's actions silently (the Bot must be told control was taken).
- Screenshots persisted to the transcript or message history at full size (context and disk bloat), or written to disk.

## Design

### Box image (`packages/server/docker/box-display/Dockerfile`)

- Base `FROM node:20-bookworm@sha256:<pinned digest>`, so the image is by construction a superset of today's default box (node 20, npm, git, curl, python3, build tools). Add only the display packages via `apt-get` with exact versions pinned in the Dockerfile: `xvfb`, `openbox`, `chromium`, `x11vnc`, `xdotool`, `scrot`, `imagemagick`, `socat`, `fonts-noto-core`, `fonts-noto-color-emoji`. Then `corepack enable` so `pnpm` exists. A comment on each pin says why. Do not use `latest` anywhere. The digest and apt versions are looked up and recorded by the builder on a machine with network access.
- The container keeps running as **root**, exactly like today's box (so the existing root-owned `/home/box` volumes of current Bots stay writable). Chromium therefore runs with `--no-sandbox`, with a Dockerfile comment saying the container is the sandbox (caps dropped, `no-new-privileges`, no host mounts). Non-root is a later hardening, not this spec.
- `/usr/local/bin/box-display` (shell script in the image): starts, only if not running, in order: `mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix`, `Xvfb :1 -screen 0 1280x800x24 -nolisten tcp`, `openbox`, `x11vnc -display :1 -localhost -rfbport 5900 -nopw -shared -forever -noxdamage`. No `websockify`: the server speaks WebSocket to the renderer and raw RFB to `127.0.0.1:5900` through the pipe, so there is one less process and the RFB filter sees raw RFB. Everything binds to `127.0.0.1` inside the container. Idempotent, returns when `xdotool getdisplaygeometry` succeeds. Adaptive wait: up to 60 s per stage while the process is alive, an immediate failure with the log tail when it died. `/usr/local/bin/box-browser <url?>` (also in the image) starts Chromium on `DISPLAY=:1` with `--no-sandbox --no-first-run --user-data-dir=/home/box/.chrome-profile --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222`, only if not already running; the Bot's `box_shell` or the `computer` tool uses it, and the CDP port is likewise loopback-only in the container.
- `/usr/local/bin/box-display-stop`: kills those processes. Called nowhere automatically except by the idle logic below.
- Build: `pnpm box:build` runs `docker build -t boathouse-box-display:1 packages/server/docker/box-display`. No registry push or pull. `BOATHOUSE_BOX_IMAGE` keeps working and overrides; the default stays `node:20-bookworm` until the display image exists locally (see Decided). Resolution at box start (`resolveImage`): if `BOATHOUSE_BOX_IMAGE` is set use it, else use `boathouse-box-display:1` if `docker image inspect` finds it, else `node:20-bookworm`. The image is opt-in until built (see Decisions); nothing downloads automatically. A box without the display image reports `display: 'unavailable'` (below), and the Computer tab shows a one-line "Build the display image: pnpm box:build" hint with a Copy button.
- Resources: the existing `--memory 2g --cpus 2` stay. Add `--shm-size 512m` (Chromium needs `/dev/shm`) on `docker run`. Existing `HARDENING_FLAGS` (`no-new-privileges`, `--pids-limit 512`, drop `NET_RAW` and `SYS_ADMIN`; no `--read-only`) stay unchanged and were checked: they allow Xvfb with a writable `/tmp`. The builder confirms Chromium stays under the 512 pid limit in the manual checklist.

### `SandboxDisplay` on the Docker provider (`plugins/computer/docker.ts` + `docker-display.ts`)

`Sandbox` (in `slots.ts`) has an optional `display?: SandboxDisplay`; the Docker provider fills it, a cloud sandbox may supply its own or omit it. The interface already exists; this spec implements it in `docker-display.ts` and wires it into `createDockerBox`.

```ts
interface SandboxDisplay {
  size: { width: number; height: number }
  status(agentId: string): Promise<'ready' | 'asleep' | 'unavailable'>   // never starts anything
  ensure(agentId: string): Promise<'ready' | 'unavailable'>              // exec box-display; unavailable if the script is missing
  screenshot(agentId: string, o?: { maxWidth?: number }): Promise<{ jpegBase64: string; width: number; height: number }>
  input(agentId: string, a: DisplayAction): Promise<void>                // xdotool, one action
  view(agentId: string): Promise<DisplayView>                            // Docker: { kind: 'rfb', open }; a cloud provider may return { kind: 'url', ... }
}
type DisplayView = { kind: 'rfb'; open(): Promise<DisplayStream> } | { kind: 'url'; url: string; control?: boolean }
type DisplayAction =
  | { type: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; count?: 1 | 2 | 3 }
  | { type: 'move' | 'drag'; x: number; y: number; toX?: number; toY?: number }
  | { type: 'type'; text: string }               // <= 2000 chars, xdotool type --delay 12
  | { type: 'key'; keys: string }                // xdotool key syntax, e.g. "ctrl+l"
  | { type: 'scroll'; x: number; y: number; dir: 'up' | 'down' | 'left' | 'right'; amount: number }
interface DisplayStream { send(b: Buffer): void; onData(cb: (b: Buffer) => void): void; onClose(cb: () => void): void; close(): void }
```

The Docker provider also implements the optional `Sandbox.pipe(agentId, port)` (a raw byte pipe to `127.0.0.1:<port>` in the box), which `view()` uses for port 5900 and the `browser:box` provision uses for Chromium's DevTools port 9222. `slots.ts` is the source of truth for these shapes.

- All box calls go through the existing `busy()` wrapper so the idle timer treats them as activity.
- `screenshot`: `scrot -o /tmp/s.png`, then `convert /tmp/s.png -resize <maxWidth>x -quality 70 jpg:-` in the box (default `maxWidth` 1280; JPEG q70 is roughly 100 KB so history stays small; the existing `checkImage` rules apply). The returned width/height are the **sent** image size; the tool maps coordinates back (below).
- `input` composes `DISPLAY=:1 xdotool ...` and passes user text via stdin or an argv element, never string-interpolated into a shell (`exec` array form). Coordinates are validated as integers inside `0..1279` and `0..799`.
- `view()` for Docker: `open()` runs `docker exec -i <box> socat - TCP:127.0.0.1:5900` via the injectable `spawn` (the same path as `pipe(agentId, 5900)`). One `docker exec` process per viewer (max 2 per Bot). It does not count as `inflight` (see Idle).
- `createDockerBox(image, { idleMs, docker, spawn })` keeps the `spawn` option (defaults to `node:child_process.spawn`). `reset` closes every open `DisplayStream` of that Bot (tracked in a `Map<agentId, Set<DisplayStream>>`) before `docker rm -f` and `volume rm`. The `computer` plugin's test fake provider (`makeCtx`'s hidden `fakebox`) gains no-op `display` members.
- The `browser:box` provision (`plugins/computer/browser.ts`) implements `cdp(agentId)`: CDP over `sandbox.pipe(agentId, 9222)` to the DevTools websocket (`/json/version` then ws), implemented once in `plugins/computer/cdp.ts` with an injectable pipe; the builder may use `node -e` inside the box instead if smaller. It returns null if Chromium is not running, and it replaces the stub in `plugins/computer/index.ts`.

### Idle behavior

- The display stack starts on first `display.ensure()` call (first view open or first `computer` tool call), not at box start.
- The viewer connection alone never keeps a box awake (frames from an unchanged screen are tiny but nonzero). Concretely: `display.view().open()` does not call `busy()` for its lifetime; the proxy calls `touch()` only on owner input messages (control mode) and Bot actions. A viewer left open on an idle Bot lets the box stop at the normal 15 minutes; the view then shows "Asleep. Click to wake" (a click calls `display.ensure()`).
- On `docker stop` the display processes die with the container; `display.ensure()` restarts them on next use. No separate display idle timer.

### Server plugin: extend `computer` (`plugins/computer/index.ts`, new `plugins/computer/display.ts`)

The plugin gains the tool and the routes via existing manifest hooks. Every route and the tool resolve the sandbox with `ctx.slots.get('sandbox', { agent })` and use its `display`; when the active sandbox has no `display`, the display routes answer `display: 'unavailable'` (no 5xx) and the `computer` tool is hidden: the `computer` manifest's `status` reports the consumer-style hint ("Sandbox: <provider label> has no screen") when the global sandbox lacks `display`, and the tool's per-Bot check throws `SlotError`-style text for a Bot overridden to such a sandbox. Core files only get the generic additions listed under "Core changes".

- **Tool `computer`** (one tool, action in the input, mirroring Anthropic's schema so Claude models are trained on it):
  - **JSON-schema tool only in v1.** An ordinary `ToolDef` named `computer` whose properties mirror Anthropic's computer-use schema (`action`, `coordinate`, `text`, `scroll_direction`, `scroll_amount`, `duration`), with the screen size (1280x800) in the description. The typed `computer_20250124` tool and its beta header are a follow-up; they would need a new tool-list branch and rejection fallback in `claude.ts` and are not needed for the feature. No `ToolDef.typed` field.
  - Actions: `screenshot`, `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click`, `mouse_move`, `left_click_drag`, `type`, `key`, `scroll`, `wait` (max 10 s), `cursor_position`. All but `screenshot`, `wait`, `cursor_position`, `mouse_move` are **acting** actions.
  - Screen size sent to the model: 1280x800 (no scaling needed at the default; the scaling hook exists only so `maxWidth` < 1280 maps coordinates back by `1280 / sentWidth`).
  - Every acting action returns the action result text plus a fresh screenshot (after a 400 ms settle), attached with `c.attach(...)` (see Core changes), so the model sees the effect. `screenshot` returns one.
  - Surface: `computer` (new `Surface`, see Core changes) for acting actions. `screenshot`, `wait`, `cursor_position`, `mouse_move` are ungated reads (one tool, so the schema stays Anthropic-shaped: `ToolDef.surface` becomes `Surface | ((input) => Surface | undefined)`, resolved through one helper `toolSurface(def, input)` in `tools/types.ts` that `approvals.ts`, `snapshot.ts` and the `tool_call` entry writer call; a function returning `undefined` falls through to the apps-spec `writes` rule, which does not apply because the tool is not marked `write`).
  - `summary`: `Click (640, 412)`, `Type "hello wor…"`, `Press ctrl+l`. `detail`: summary plus the last screenshot's thumbnail when available (see Approvals).
  - A turn that reads untrusted content (taint) still permits `computer` actions only through approval, regardless of mode (same rule the taint guard applies to other write surfaces).
  - Per-turn cap: 60 acting actions, then the tool returns "Action limit reached for this turn; tell the owner what you did and what is left." The cap is a constant.
- **Owner takeover signal.** While the owner holds control, the plugin records `controlBy[agentId] = Date.now()`. `computer` actions during control, and for 10 s after it ends, return "The owner is controlling the screen right now. Stop and wait." without executing. Control start also appends a short system note to the next turn's context via the plugin `context` hook: "The owner took control of your screen at <time>. Take a fresh screenshot before acting."
- **Context hook** (`context`, only when the turn has the `computer` tool): 3 lines: the display exists at `DISPLAY=:1`, launch GUI programs with `DISPLAY=:1 chromium --no-first-run <url> &`, screenshots cost tokens so take them only when needed. Added to `guide` instead if the builder finds a `guide` is lighter; the point is no new core code.
- **Screenshots in transcript/history.** The full JPEG goes to the model for the live turn only. Persisted: a thumbnail (max 320 px wide, JPEG q60, at most 40 KB) in a new optional field `thumb?: { dataBase64: string; width: number; height: number }` on the existing `tool_call` entry (no new entry kind, so no exhaustive-switch changes). Message history is pruned by a pure `pruneImages(msgs, keep = 2)`: all but the latest 2 image blocks in tool results become the text `[screenshot omitted]`. It runs before every API call and again on the persisted message at turn end, so at most 2 full images ever persist. This is new code; it does not rely on the `clear_tool_uses` beta.
- **Routes** (`routes(app, ctx)`, behind owner auth by the plugin-route rule):
  - `GET /api/agents/:id/display` -> `{ state: BoxState, display: 'ready' | 'unavailable' | 'asleep', width: 1280, height: 800, imageHint?: string }`. Does **not** start the box.
  - `POST /api/agents/:id/display/wake` -> starts box and display; returns the same shape. 5 s rate limit per agent.
  - `GET /api/agents/:id/display/ws` (websocket upgrade): see below.
  - `POST /api/agents/:id/display/control {on: boolean}` -> sets or clears `controlBy`; audited (`display_control`).
  - `GET /api/agents/:id/display/screenshot` -> JPEG (q70, max 640 px wide), for the chat card and approval card (owner auth, no caching headers, <= 1 per second per agent).
- **Websocket proxy.** Node's HTTP server in `main.ts` needs an `upgrade` handler (the `serve()` return value is the `http.Server`). Add dependency `ws@8.18.x` (server) and handle `upgrade` for exactly `^/api/agents/([^/]+)/display/ws$`:
  1. Authenticate: the token comes from `Sec-WebSocket-Protocol: bearer.<token>` (browsers cannot set `Authorization` on a websocket). A `?token=` query string is **rejected on this path** (new code: the existing `/events` route accepts it, this one must not, so tokens do not land in logs). Compare with the same `timingSafeEqual(digest(..))` check as `http.ts`, via the exported `makeAuthed(token)` (see Core changes). Failure: write `HTTP/1.1 401`, destroy the socket, audit `auth_failure`.
  2. Check `Origin` is empty (Electron) or the app origin; reject others.
  3. Resolve the agent id; reject unknown agents. The container name comes only from `boxName(agentId)` inside the Docker provider, never from the request.
  4. Call `display.ensure(agentId)`; then `display.view(agentId)`. For `kind: 'rfb'`, `open()` and pipe binary frames both ways; the destination is fixed: `127.0.0.1:5900` inside that one container. A `kind: 'url'` view is not proxied: the route returns it as JSON and the renderer frames it (see Desktop).
  5. **View-only enforcement is on the server**, not just the client (applies to `kind: 'rfb'` only): while `controlBy[agentId]` is unset, drop every client-to-server RFB message except protocol handshake and `FramebufferUpdateRequest` (type 3). Dropping is done by parsing RFB client message types (0 SetPixelFormat, 2 SetEncodings, 3 FramebufferUpdateRequest allowed; 4 KeyEvent, 5 PointerEvent, 6 ClientCutText dropped) on the raw RFB stream. The filter is a small state machine: it first passes the 12-byte client `ProtocolVersion` (the server must have answered `RFB 003.008`, else close), the 1-byte security choice and the 1-byte `ClientInit`, then switches to message parsing (about 60 lines, unit-tested byte by byte). If it loses sync or sees an unknown type, close the socket (fail closed).
  6. Max 2 concurrent viewer sockets per Bot, 1 controlling. Idle socket (no messages either way for 10 min) closes. Frame size cap 8 MB. Close the socket when the box stops.
- **Approval cards.** `computer` approvals use the existing approval card with kind `computer`: the title is the summary, the body shows a **current screenshot** (fetched from `/display/screenshot`) with a red marker at the target coordinate for click and drag actions (client-drawn overlay from the action's coordinates), and the usual Approve/Deny/Always allow (surface-level). Denying returns "The owner denied this action." The screenshot is a thumbnail (max 640 px), kept in the approval record only until it resolves.
- **Audit.** `computer_action` rows with `{agentId, action, coordinate?, textLen}`. Typed text and key sequences are NOT written to the audit log (they can contain passwords); length only. `display_control` and `display_view` (open/close) are audited.

### Core changes (minimal, generic)

- `protocol`: add `'computer'` to `Surface`, `SURFACES`, `DEFAULT_APPROVAL_MODES` (`needs-approval`), `SURFACE_TITLES` ("Operate the Bot's screen"), and `TOOL_SURFACES` where the others live; add the optional `thumb` to the `tool_call` entry. These are additive one-liners placed after `swarm/apps` lands (it also edits those lists). The Settings approvals table picks the surface up from the lists.
- `ToolDef.surface`: `Surface | ((input) => Surface | undefined)`, with the `toolSurface` helper above. Existing tools are unchanged (a plain `Surface` still works).
- **Image tool results via a side channel, not a new `run` return type.** `ToolCtx` gains `attach(images: { mediaType: 'image/jpeg'; dataBase64: string }[], thumb?: Thumb)`; `run` still returns `Promise<string>`, so no existing tool or caller of `run` changes. In `loop.ts` (the result builder near the `tool_result` at line ~585), if a call attached images, the `tool_result` content becomes `[{type:'text',text}, ...image blocks]`; `ToolResult.content` widens to `string | ContentBlock[]`. The builder enumerates every consumer of `ToolResult.content` (history append, usage/size accounting, the transcript `output` field, provider adapters) with `tsc` and adds a test per consumer; the `tool_call` entry gets `thumb` and its `output` stays the text. Provider adapters that cannot take images in tool results flatten attached images to `[image]` (the tool is not offered to them anyway).
- `http.ts`: extract the closure into `export function makeAuthed(token: string): (given?: string) => boolean`; `createApp` uses it; `main.ts` builds one from the same token. Behavior of existing routes (including `/events?token=`) is unchanged.
- **Plugin upgrade hook.** `PluginManifest.upgrades?(ctx: Ctx): { pattern: RegExp; handle(req: IncomingMessage, socket: Duplex, head: Buffer, match: RegExpMatchArray): void }[]`, boot-time only like `routes`. `main.ts` registers one `server.on('upgrade', ...)` that matches the path against all manifests' patterns and passes the request on; no match means `socket.destroy()`. Authentication stays inside the plugin handler using `makeAuthed`. There is no `ctx.http`.
- `createDockerBox`: the `display` members, `pipe`, `spawn` option and image resolution (`resolveImage`) above (all in `plugins/computer/`). `config.ts`: no change beyond `boxImage` remaining the override.
- **Dependencies:** server `ws` (exact `8.18.x`) and `@types/ws` (dev); desktop `@novnc/novnc` (exact `1.5.x`). Both added with `pnpm add` at build time (needs network); neither is in the repo today.

### Browser handle for other plugins

This is the `browser` slot (`Browser` in `slots.ts`), and `BoxBrowser` is its `box` provision (id `box`, label "Chromium in the Bot's computer"). The slot is what chrome-import codes against, via `ctx.slots.get('browser', { agent })`: `ensure(agentId)`, `cdp(agentId): Promise<CdpClient | null>` (CDP over `sandbox.pipe(agentId, 9222)`) and `onStart(agentId, cb): () => void` (fires when `box-browser` first starts Chromium for that Bot, detected by the tool/`box_shell` launch wrapper or a poll of `/json/version` while the view is open). The profile lives in `/home/box/.chrome-profile` on the Bot's volume, so it survives container restarts and `box.reset` wipes it.

### Desktop

- The Computer tab (`RightPane.tsx` `Computer`) becomes `plugins`-neutral: the existing status card stays at the top (state, refresh, reset), with a **Screen** card below it:
  - Top bar: state badge (`Live`, `Asleep`, `Starting`, `No display image`), **Take control** switch (off by default), a **Pop out** button (opens the same view in the existing viewer pane or a larger modal), and a fit/100% zoom toggle.
  - Body: for a `kind: 'rfb'` view, noVNC `RFB` canvas, scaled to fit, `viewOnly = !control`, `scaleViewport = true`, `clipViewport = false`, `showDotCursor = true`, `qualityLevel = 6`, `compressionLevel = 4`. Connect URL `ws://127.0.0.1:<port>/api/agents/:id/display/ws` with subprotocol `bearer.<token>`; base URL and token come from `renderer/src/api.ts` and `lib/sse.ts` (which build the `/events` URL), but the websocket never puts the token in the URL. If the renderer has a CSP, `connect-src` gets the server origin as `ws:`. noVNC 1.5 uses top-level await, so the renderer build target must be `esnext` (Vite `build.target` and `optimizeDeps.esbuildOptions.target`). Disconnect when the tab is hidden or the Bot changes; reconnect with backoff on drop (max 5 tries), then "Disconnected. Retry".
  - For a `kind: 'url'` view (a cloud sandbox's own live view) the card renders a sandboxed `<iframe src=url>` instead; the RFB filter, the websocket proxy, Take control and the noVNC settings below apply to `kind: 'rfb'` only (a URL view is view-only here).
  - Asleep: a still frame is not available, so show a dark placeholder with "Asleep. Click to wake" and the last known `thumb` from a `computer` `tool_call` entry if any.
  - **Take control**: confirm once per session ("You'll control this Bot's screen. It will pause while you do."), then `POST /display/control {on:true}` and set `viewOnly=false`. Turning it off, closing the tab, switching Bots, or a 10-minute input-idle timeout all call `{on:false}`. While on, the border is accent-colored with a "You're in control" chip; while the Bot is mid-action and control is off, a subtle pulse "Bot is working" chip appears (driven by in-flight `computer` tool events).
  - While the Bot is acting and the owner clicks Take control, the in-flight action completes; the next action returns the "owner is controlling" message.
- **New dependency:** `@novnc/novnc` (desktop renderer, bundled; MPL-2.0). It is the only new renderer dependency. Server adds `ws`. No other deps.
- **Per-plugin surface:** the Screen card and the "No display image" empty state (build hint with Copy) are this plugin's widget and onboarding; the global first-run flow is in `2026-10-22-onboarding-design.md`, which may link to this hint.
- **Chat:** a `computer` tool call renders as the normal tool card with its `thumb`; clicking it switches the right pane to the Computer tab. An approval for `computer` shows the screenshot with marker as described.
- **Keyboard:** the canvas takes keyboard focus only in control mode (`focusOnClick = true` then); view-only never captures keys, so app shortcuts keep working.
- **Settings > Approvals:** shows the new surface row automatically.

### Security

- The only ingress is the authenticated server websocket; the container has no published ports and `x11vnc` and Chromium's DevTools port bind `127.0.0.1` inside it. The VNC server has no password because nothing can reach it except through the server; a comment in the Dockerfile and a test (below) pin this.
- Tokens are never in URLs or logs. The websocket token travels in the subprotocol and the server answers with the same protocol string without echoing it into logs.
- View-only is enforced server-side (RFB filter), not only by the noVNC flag.
- The browser inside the box is a normal untrusted-web surface: page content seen only through screenshots is injection surface. Therefore screenshots taken during a computer session **taint the turn** the same as `web_fetch` results (add `computer` to the plugin's `untrusted`), which already forces approval for outbound tools after reading them.
- Secrets never reach the box: no env passthrough (unchanged), no mounted credentials. Chrome login import has its own spec and approval design; it reaches the box browser only through the `browser` slot's `cdp` and never mounts anything.
- Typed text and keystrokes are excluded from the audit log. Thumbnails live on `tool_call` entries and are removed with the Bot's transcript when the Bot is deleted; a box reset does not touch the transcript. No screenshot is ever written to disk or Outputs.
- Reset (the sandbox's `reset`) also closes any open display sockets for that Bot.

## Tests

All with fakes: no real Docker, network or X server in unit tests.

- `docker.test.ts` (was `box.test.ts`; extend, fake `DockerFn`; `sandboxContract` already runs here and covers `display` members once present): `display.ensure()` runs `box-display` once for concurrent callers, returns `unavailable` when the script is missing (exit 127); `display.status` never starts anything; `screenshot` parses base64 JPEG output and honors `maxWidth`; `display.view()` returns `{kind:'rfb'}` and its `open()` uses the injected `spawn` with `socat ... 127.0.0.1:5900` as an argv array; `input` builds argv arrays (assert a `type` with `;$(rm -rf /)` and quotes passes as one argv element, not through a shell); coordinates outside `0..1279`/`0..799` and non-integers throw; `resolveImage` order (env override, then local display image, then node fallback) from fake `docker image inspect`; `display.ensure()` and `input()` count as busy (idle timer not firing mid-action, using the existing fake-timer pattern); `reset` closes open display streams.
- `computer-tool.test.ts` (fake sandbox provider with `display` no-ops, chosen via `slotDefaults`, + fake ctx; `display: 'unavailable'` and a hidden tool when the sandbox lacks `display`): each action maps to the right `DisplayAction`; acting actions call `c.attach` with an image, `screenshot` attaches an image, `wait` caps at 10 s; the 60-action cap; `toolSurface` returns `computer` for acting actions and `undefined` for `screenshot`/`wait`/`cursor_position`/`mouse_move`; coordinate rescale when sent width != 1280; "owner is controlling" refusal while `controlBy` is fresh and for 10 s after; tool is hidden for non-Claude providers.
- `policy`/approvals tests: `computer` surface defaults to `needs-approval`; `screenshot` is ungated; acting actions from a tainted turn require approval even under `always-allow`; approval detail carries the target coordinate and no typed-text leakage into audit rows (assert the audit row has `textLen` and no `text`).
- `display-ws.test.ts` (fake sandbox `display.view`, real `ws` on an ephemeral port): rejects missing/wrong token (401), query-string token, bad `Origin`, unknown agent, and any path with a container name in it; accepts valid auth and pipes bytes; the RFB client filter drops KeyEvent/PointerEvent/ClientCutText when `controlBy` is unset and passes them when set, handles messages split across frames, and closes on an unknown message type; 3rd viewer socket refused; socket closes when the box stops and on reset; idle socket close with fake timers.
- `rfb-filter.test.ts`: byte-level cases for client message lengths (SetEncodings with N encodings, ClientCutText with length).
- `loop` tests: attached images make the `tool_result` content `[text, image]` in the next API call; plain-string tools are byte-identical to before; the `tool_call` entry holds only `thumb` and text `output`; `pruneImages` keeps the latest 2 and replaces older ones with `[screenshot omitted]`, applied both before the API call and on the persisted message; one test per other consumer of `ToolResult.content` found by `tsc`.
- `cdp.test.ts` (fake pipe, run through `browserContract` on the `box` provision): `cdp` returns null when `/json/version` fails and a client that round-trips `send` otherwise. `upgrade` dispatch test: a registered pattern receives the request, an unmatched path destroys the socket, and `?token=` on the display path is refused.
- Dockerfile lint test (`image-pin.test.ts`): no `latest` tag, base image has a digest, every `apt-get install` package has `=version`, no `EXPOSE`, the `x11vnc` line contains `-localhost`, the Chromium launcher binds the debugging address to `127.0.0.1`, `FROM` is `node:20-bookworm@sha256:...` (no placeholder digest or version may be committed).
- Desktop (`tsx --test src/test/*.test.ts`, pure functions only; no jsdom or vitest is added): the Screen card's logic is extracted into pure modules in `lib/screen.ts` and tested there: control state machine (on only after confirm; off on unmount, Bot switch and 10-min idle; `viewOnly` true by default), reconnect backoff (max 5), state-to-badge/placeholder mapping, and marker position scaling from action coordinates to the displayed image. The React wiring and noVNC are verified by the screenshot checklist.
- Cleanliness test still passes: no `computer`/`vnc` feature code in core files beyond the generic additions listed above.

### Manual / screenshot verification checklist (needs Docker, run once at the end)

1. `pnpm box:build` succeeds and `docker run --rm boathouse-box-display:1 box-display` brings up the stack; `docker ps` shows no published ports.
2. Open a Bot's Computer tab: state `Asleep`; click wake; within a few seconds the desktop appears (a cold machine may take up to a minute), live and view-only (typing and clicking in the canvas do nothing).
3. Ask the Bot to "open example.com in Chromium and tell me the page title": watch it happen live; the approval card shows a screenshot with a marker; after Approve the cursor moves.
4. Take control: confirm dialog, then click and type in the Bot's Chromium; the Bot's next action is refused with the control message; turn control off and the Bot continues after a fresh screenshot.
5. Close the tab or switch Bots: control released (check audit). Quit the app: no orphan sockets.
6. While live, check the view feels live (moving the Bot's cursor updates within about a second) and `docker stats` shows the box and the `docker exec socat` process using modest CPU; if laggy, lower `qualityLevel` before considering anything else (a published port stays banned). Leave a viewer open on an idle Bot for 15+ minutes: the box stops, the view shows Asleep, `docker stats` shows no CPU before wake.
7. `curl` the websocket without a token and with a wrong token: 401. Port scan of the host shows no 5900/9222.
8. Screenshots of: Asleep, Live view-only, Control on, an approval card with marker, the Settings approvals row.

## Decisions from the builder check

Questions:

1. **Scope.** This plan covers live view only. The other requested items already have specs (`2026-10-22-` chrome-import, imessage, onboarding, triggers, vault, viewers-uploads, voice, widgets) and are planned separately. Live view goes first because chrome-import needs the real `box` browser provision.
2. **Default image / Chrome import.** The display image stays opt-in via `pnpm box:build`; the Computer tab and onboarding show the one-line hint. Chrome import uses CDP cookie injection into the box profile (no host mount, no copied profile), so the "no host mounts, no secrets in the box image" stance holds.
3. **Ungated reads.** A function-valued `ToolDef.surface` with a `toolSurface` helper. A split tool would break the Anthropic-shaped single `computer` schema. The helper is added after `swarm/apps` merges, so approvals.ts and snapshot.ts are edited once.
4. **Branch.** Build on `swarm-integration` after `swarm/apps` is merged. The `Surface`, `SURFACES`, `DEFAULT_APPROVAL_MODES`, `SURFACE_TITLES` edits are one-line additions made on top of its version.
5. **`docker exec ... socat` latency.** Accepted: it keeps the VNC port off the host, max 2 viewers per Bot, one process each. The manual checklist measures it; mitigation is lower quality settings, never a published port.
6. **Pins with no network or Docker here.** Accepted. The Dockerfile is written with the pin structure and a lint test that fails on placeholders; the builder records the digest and apt versions on a networked machine, and the image build and the manual checklist run once on the owner's Mac. Until then the feature degrades to "No display image".
7. **Test depth.** `node:test` plus fakes, no jsdom or vitest. Screen-card logic is extracted into pure modules and tested; the React wiring is covered by the screenshot checklist.

Contradictions fixed:

1. **`ctx.http.onUpgrade` did not exist.** Replaced by a boot-time `PluginManifest.upgrades` hook and one `upgrade` listener in `main.ts`.
2. **`authed` is a closure.** Extracted as exported `makeAuthed(token)`; the "query string rejected" rule is new code on the display path only.
3. **`run` returns `string`.** Kept. Images use a `ToolCtx.attach` side channel; only `ToolResult.content` widens, and every consumer is enumerated and tested.
4. **`typed?: ToolParam` and beta fallback.** Dropped for v1: JSON-schema `computer` tool only. The typed tool is a follow-up.
5. **No image-history hook / `clear_tool_uses` reuse.** Replaced by a pure `pruneImages` run before API calls and on the persisted message; screenshots to the model are JPEG q70.
6. **`{kind:'screenshot'}` entry.** Replaced by an optional `thumb` on the existing `tool_call` entry; no new entry kind.
7. **Missing deps and `renderer/api.ts`.** Deps are added at build time with exact versions; the renderer files are `renderer/src/api.ts` and `lib/sse.ts`; noVNC needs an `esnext` build target and a `connect-src` check.
8. **No injectable `spawn`; Box fakes.** `spawn` added to `createDockerBox` options; new `Box` members are required and `tsc` finds every fake.
9. **`reset` and volume ownership.** `reset` now closes tracked display streams. The container stays root (as today), so existing root-owned `/home/box` volumes work; Chromium uses `--no-sandbox`.
10. **Node 18 / missing npm and pnpm.** The image is `FROM node:20-bookworm@sha256:...` and runs `corepack enable`, a true superset of today's box.
11. **`HARDENING_FLAGS` unchecked.** Checked: no `--read-only`; `box-display` creates `/tmp/.X11-unix`; `--shm-size 512m` added; the pid limit is checked in the manual list.
12. **swarm-files overlap.** No screenshot is saved to disk or Outputs; only the 40 KB thumbnail persists.
13. **Built on `build` alone.** Not possible; see ruling 4.
14. **Also found:** websockify speaks WebSocket, not raw RFB, so the "filter raw RFB after websockify" step could not work. `websockify` is removed; the server's `ws` plus `socat` to x11vnc `:5900` carries raw RFB, and the filter handles the RFB handshake before message parsing.

## Decided by Claude (owner may override)

- **Resolution fixed at 1280x800.** Matches the computer-use sweet spot and avoids a scaling layer. Resizing is a later feature.
- **Display stack starts lazily**, not at box start, so ordinary shell Bots pay nothing.
- **Default image stays `node:20-bookworm` until the display image is built locally**; the Computer tab tells the owner how to build it (`pnpm box:build`), and the onboarding spec may link the hint. A first-run auto-build is not done (no surprise multi-GB downloads).
- **Screenshots taint the turn.** Safer than the alternative and consistent with `web_fetch`. Cost: after the Bot looks at a webpage, outbound actions need approval even in `always-allow`.
- **Typed text is not audited**, only its length.
- **`openbox` over a heavier desktop** (small, no panel needed). **`x11vnc` + noVNC** over a `ws` proxy and `socat`, rather than a custom screenshot streamer. `websockify` is dropped because the server already terminates WebSocket.
- **View-only is filtered in the server**, not trusted to the client.
- **`ws` as the websocket library** (the Node server has none today).
- **60 acting actions per turn** as a runaway guard.

## Depends on

- The tool-policy and surface changes in `swarm/apps` (it already adds `writes` and a `ToolDef.surface`/`write` field). This spec is built on `swarm-integration` after that merge. Independent of the other specs otherwise; Chrome import (`2026-10-22-chrome-import-design.md`) depends on this one.
- `2026-10-22-capability-slots-design.md` (implemented): `Sandbox`/`SandboxDisplay`/`Browser` in `slots.ts`, `ctx.slots.get`, the `computer` plugin's `sandbox:docker` and `browser:box` provisions.
- Docker present on the owner's Mac (same as the existing box).

## Left to the builder

- Exact pinned apt versions and the base-image digest (record them in the Dockerfile at build time; re-pin deliberately).
- Whether the `browser:box` `cdp` uses `socat` or a tiny `node -e` bridge inside the box.
- Behavior for non-Claude providers: the default is "tool not offered"; offering the JSON-schema fallback to vision-capable providers is optional if `providers` makes it trivial.
- Thumbnail encoder (sharp if already installed, else `convert` inside the box).
- Whether `browser.ts` lives beside `index.ts` or inside it; the `Browser` interface in `slots.ts` is fixed.
- Layout polish of the Screen card and the pop-out modal, within the existing design tokens.

## As built (b3/liveview)

Deviations from the design above, decided while building:

- **Adapters over the slots.** `plugins/computer/sandbox.ts` (`sandboxFor(ctx, agent)` is `ctx.slots.get('sandbox')`) and `plugins/computer/browser.ts` (`browserFor` is `ctx.slots.get('browser')`; `createBoxBrowser` is the `browser:box` provider) are the only files in the plugin that resolve a sandbox. The Docker provider (`index.ts`) gives its sandbox a `display` and a `pipe`; the Docker screen code is `docker-display.ts` (xdotool/scrot/socat argv, `view()` returning `{kind:'rfb'}`).
- **Extensions to the slot interfaces** the slots spec should adopt: `SandboxDisplay.status(agentId)` (`ready | asleep | unavailable`, never starts anything) and `Sandbox.pipe?(agentId, port)` (a raw byte pipe to a loopback port in the sandbox, used by `browser:box` for CDP; or move `browser:box` into the docker provider).
- **Box browser API for Chrome import** (stable): `browserFor(ctx, agentId)` -> `Browser { ensure(agentId): 'ready'|'unavailable'; cdp(agentId): CdpClient|null; onStart(agentId, cb): () => void; view?(agentId) }`, `CdpClient { send(method, params?): Promise<unknown>; close() }`. `onStart` fires from `ensure` when Chromium is newly launched (not for a browser the Bot launched itself through `box_shell`). Always `close()` a client; each is one `docker exec socat` pipe.
- **Core hooks added (all generic)**: `Surface 'computer'`; `ToolDef.surface` may be a function (`toolSurface`); `ToolDef.gateWhenTainted` (asks after earlier or sibling untrusted reads, never for being the reader itself); `ToolDef.auditRedact` (the one audit-redaction mechanism: named fields become `<key>Chars` in the tool_call and approval audit rows and the approval rule, nothing else is dropped; `computer` redacts `text`); `ToolCtx.attach(images, thumb?)` with `pruneImages` (model history and stored history keep the latest 2); `tool_call.thumb`; `PluginManifest.upgrades` with one `upgrade` listener (`upgrade.ts`); `makeAuthed`; `HttpError` 429. The websocket handler reads the owner token with `ensureToken(dataRoot)`.
- **Prompt bytes**: no new guide or context block for ordinary turns; the how-to lives in the `computer` tool description (deferred by tool search). A context line appears only after the owner took control.
- **Not built**: the typed `computer_20250124` tool; "Pop out" is a large overlay rather than a separate pane; clicking a `computer` tool card's thumbnail opens the Computer tab (bus event) but nothing selects that call.
- **Security pass (before merge)**: the RFB filter accepts only `RFB 003.008` from the client (3.3 has no client security byte, which would shift every later message by one) and has fuzz tests against an independent strict parser; the server pings viewers (a vanished one is dropped within two periods) and cuts a client that sends more than 64 KB before the screen is up; the `computer` tool re-checks the takeover state after the screen is ensured, right before it acts; `box-display` waits adaptively (60 s per stage, immediate failure with the log when a process died) and the `docker exec` calls carry a host-side backstop. Known limit: the Bot can still use `xdotool` through `box_shell` (same X server), so takeover blocks the `computer` tool, not the shell.
