# Skydive-style live control for Tabs bot computers: design

Date: 2026-12-20. Design only, no product code. Inputs: `skydive-alternatives.md` (open-source projects and vendor APIs) and `bot-computers-today.md` (code read of origin/build f1961cda9). Figures are as those two reports read them; vendor prices must be rechecked before spend.

## 1. Recommendation

**Build the loop in Tabs, as a new plugin. Use the open-source projects as references for the pattern only. Adopt no dependency and vendor no code.**

Reasons:

- **Fit with the VM.** All four candidates (Freefall, OpenSkydive, DeskDive, Opendive) act on the machine they run on. None has a VNC, RDP or in-guest mode. A Tabs bot computer is a Debian container (Docker) or one small Linux VM (Apple `container`) with Xvfb 1280x800 and no host ports. To use one of them we would have to install it inside the guest. Freefall and OpenSkydive are macOS-only, so they cannot run in the guest at all. DeskDive (Linux X11) and Opendive (GNOME Wayland validated) would need a desktop stack the image does not have. We also have no GPU, ScreenCaptureKit or accessibility permission dialogs inside Xvfb.
- **Maturity.** All were created 2026-12-14 to 2026-12-16, so none is a week old. Each has one main author. Star counts (Freefall about 36k on 57 commits and 2.2k issues in 5 days) do not match the history.
- **Security.** Freefall and DeskDive ship curl-to-sh installers, and Freefall and DeskDive strip macOS quarantine. Opendive's default mode gives full control, and it has a `system()` tool that can run terminal commands. Opendive's policy is in-process, not a sandbox. Putting any of these inside a bot computer hands a week-old, unaudited project the bot's whole screen and shell. Our isolation model (user `box` versus user `chrome`, hardening flags, approval on login, payment and send) would then depend on that project.
- **License.** MIT and Apache-2.0 would allow vendoring. License is not the blocker. DeskDive's license is ambiguous (API says Apache-2.0, README says MIT OR Apache-2.0), so read its LICENSE files before copying anything.
- **The part worth having is small.** The core is (a) frames in at about 1 FPS, (b) function-call actions out, (c) a stop and takeover rule, (d) a confirmation gate. Tabs already has most of (c) and (d). The missing parts are the guest agent, the transport and the realtime client, which the existing plugin seams fit. No candidate gives us those pieces.
- **Vendor video tops out at about 1 FPS** (OpenAI, Gemini), so "Skydive-style" in practice means fast sampled frames plus voice. A Rust or Swift screen-capture stack buys nothing here.

Borrow these patterns, as ideas only: send changed frames only, keep a dry-run mode, double-Esc and a HUD stop, user input pauses the agent, a confirm step for sends, deletes, purchases and credentials, and never read password-field values.

Re-check the field in about four weeks. If one project grows real remote or VM support and a signed release history, revisit adopting it as an MCP server.

About the name: "fredive" matches no project. The nearest real repo is LarryWg/freedive, an Android phone agent, which is not relevant. Tell the owner the four candidates above and that none is the answer.

## 2. Architecture

New plugin `packages/server/src/plugins/computer-live/`, with one small optional addition to the existing `SandboxDisplay` interface. No edits to `loop.ts`, `http.ts`, `db.ts`, `prompt.ts` or `snapshot.ts`, as the repo rules require. If a generic hook is missing, add the hook first as its own change.

### 2.1 Shape: a realtime "driver" under the normal Bot

The Bot's brain stays Claude (`claude-cli`), because the plan CLI cannot take live video. A new tool `computer_live` (manifest tool, `surface: 'computer'`, untrusted, taints the turn) starts a **live session**: a server-side realtime model connection that looks at the bot's screen and acts for a bounded time, then returns a text summary and a final screenshot to the Bot.

```
Bot (Claude)  --computer_live(task, max_minutes)-->  LiveSession (server)
                                                      |        ^
                       frames (JPEG, ~1 FPS) <--------+        | tool calls: click, type, key, scroll, drag, done
                       guest agent (in the box)               | audio (optional, phase 2)
                                                      v        |
                                              Realtime model (OpenAI GPT-Live or Gemini Live)
```

The realtime model gets function tools, not raw pointer events. Each call maps through the existing `toDisplayAction` to a `DisplayAction`. This keeps one action vocabulary, one audit trail, and one place to gate.

### 2.2 Screen stream out of the VM

- Add a small guest agent to the image (`docker/box-display/live-agent.mjs`, runs under the node already in the base image). It runs as user `chrome`, next to Xvfb, and speaks length-prefixed frames on stdout and commands on stdin.
- Capture: loop of `scrot` or `import` at the configured rate (default 1 FPS, max 2), downscale to 1024x640 (keeps the 1280x800 aspect), JPEG quality about 60. Skip a frame when its hash equals the previous one (changed-frames-only, as the projects do). No ffmpeg or PipeWire is needed in phase 1, which keeps the image change small. Audio and true video are out of scope.
- Transport: the server opens one persistent `openPipe` to the agent (`docker exec -i ... node live-agent.mjs`; Apple `container exec` the same way). No host ports are published, matching the Apple container rule. One long exec replaces one exec per look.
- New optional method on `SandboxDisplay`: `live?(opts): LiveChannel` where `LiveChannel = { frames: AsyncIterable<Frame>, send(cmd), close() }`. `Frame` carries `{ seq, ts, width, height, jpeg }` and the scale from frame to screen. Docker and Apple backends implement it with the agent. A fake implements it for tests.
- The owner's view is unchanged: noVNC over the existing RFB tunnel. The live agent does not feed the owner.

### 2.3 Input path

- The agent also reads commands from the same pipe and runs them with a persistent `xdotool` (stdin script mode, one process kept alive), so there is no per-action `docker exec` cost. Verify in the spike that `xdotool` reads a command stream on stdin on bookworm. If not, the agent spawns `xdotool` per command locally, which is still much cheaper than a CLI exec.
- Commands: `move`, `click`, `double_click`, `mouse_down`, `mouse_up`, `key`, `key_down`, `key_up`, `type`, `scroll`. The key-down and key-up and mouse-down and mouse-up commands cover what the exec path lacks, for drags and holds.
- Coordinates arrive in frame space. The controller maps them to 1280x800 with the frame scale and checks bounds (the same integer check as `docker-display.ts:24`). Typed text keeps the 2000-character cap.

### 2.4 Model connection

- Interface `RealtimeDriver`: `connect({ model, tools, instructions })`, `sendFrame(frame)`, `onToolCall(cb)`, `sendToolResult()`, `sendText()`, `usage()`, `close()`. Two adapters behind it, plus a scripted fake.
- **OpenAI (primary):** GPT-Live-1.2 over WebSocket from the server (WebRTC is not needed because the server is the only peer). Frames go as image input items at 1 FPS. Tool calls come back as function calls.
- **Gemini Live (second adapter, and the cost option):** WebSocket Live API with JPEG frames at up to 1 FPS.
- **xAI Grok: not usable for this.** The Grok voice docs describe audio input only, with no image or video frame input. Revisit if xAI adds vision to realtime. Grok stays a chat provider.
- **Claude: not usable for live video** through the plan CLI, so it stays the Bot's brain and the `computer` tool path.
- Keys are bring-your-own, stored in the existing secret store used by provider plugins, never in settings JSON, never logged. The ChatGPT sign-in (`siwc`) may not entitle the Realtime API. Assume a separate OpenAI API key is needed and confirm in the spike.
- Frame budget: the model sees only the latest frame. If the model is busy, drop old frames instead of queueing them.

### 2.5 Watch, take over, stop

- **Watch:** the owner already watches the X display in noVNC. Add a live caption feed (what the model says it is doing and the last action) over the existing Bot event channel, and a pointer-intent marker in the desktop viewer (phase 4). The `url` view kind stays unimplemented; it is not needed.
- **Take over:** `controlFor(ctx)` is the single source of truth. The controller checks `blocksBot` and `epoch` before **every** command and every tool result. When the owner takes control: stop sending frames, drop any pending model tool calls, send the model a "paused, owner has the screen" message, and keep the session open for the 10 s grace period. After the grace period, and after handback, resume with a fresh frame and the handback note. If the owner holds control past a limit (default 2 minutes), end the session and return to the Bot with the existing handoff note.
- **Stop:** hook `halt`, `haltAgent`, `onAgentDelete`, box stop and `closeViewers`. Stop closes the realtime socket, closes the guest pipe, releases keys and buttons (`key_up` and `mouse_up` for anything held), and returns `stopped` to the Bot. Add an always-visible Stop in the desktop Screen card while a live session runs. Double-Esc inside the guest is not needed (the owner is in noVNC), but the Esc key in the viewer while the owner holds control already routes to the owner.
- **Limits:** session max minutes (default 10, hard max 30), max commands per minute (default 120), max total commands (default 600), idle timeout 60 s with no model action. The existing 60-actions-per-turn cap applies to the Bot's own `computer` tool; live sessions get their own counters.

### 2.6 Safety: risky actions use the existing approval system

- **Session grant:** starting a session needs one approval through the `computer` surface, showing the task, the model and vendor, the time limit and the estimated cost. This grant covers ordinary clicks, scrolls and keys for that session only. It never carries to another session or Bot.
- **Per-action gate stays for risky actions.** Before a click, `key` Enter or `type`, the controller runs the same detectors as `tool.ts:167-183` (login, payment and send clicks through the DOM probe at the click point; `password.ts` for password fields). A hit pauses the model's output stream, raises a normal approval card through the existing gate with a frame snapshot, and waits. Approve runs the action. Deny returns "denied by owner" to the model. No decision before the timeout counts as deny. The probe must fail closed: if CDP is unavailable or slow, treat clicks on a Chromium window as "ask" and clicks elsewhere per the existing rule.
- **Password fields:** typing into a focused password field is refused, as in `display.ts`. Frames are not blanked by default, but see the risks about screen contents going to the vendor.
- **Taint and untrusted:** screen content is untrusted. The turn is tainted (`untrusted` and `gateWhenTainted`), and the realtime model's instructions say to treat on-screen text as data. The result returned to the Bot is marked untrusted.
- **Audit:** one audit record per session (start, grant, model, minutes, command counts, approvals, stop reason, vendor-reported usage) plus one per risky action. Typed text is redacted as today. Frames are not stored, apart from a final 320 px thumbnail.
- Live sessions are off by default. A per-Bot setting turns them on.

## 3. Models and cost

| Option | Frame input | Billing as read | Use |
|---|---|---|---|
| OpenAI GPT-Live-1.2 | Video over WebRTC, or image items over WebSocket | $0.07/min audio plus video, $0.05/min audio only, $0.02/min standby; per-second billing; backend model and tool use billed separately. Realtime image input $5 per 1M tokens | Primary |
| Gemini Live (Gemini 4 Live) | JPEG frames up to 1 FPS, or a WebRTC track | About $0.002/min video plus $0.005/min audio in and $0.018/min out, about $0.025/min all in. Duplex 1 is $0.105/min with 1 FPS video | Second adapter, cheapest |
| xAI grok-voice-3.0 | None documented (audio only) | $0.08/min | Not usable now |
| Claude via plan CLI | No live video | Included in plan | Stays the Bot brain |

- At the primary rate, a 10 minute session is about $0.70, and an hour of continuous driving is about $4.20 on OpenAI GPT-Live-1.2, plus tool tokens. On Gemini 4 Live it is about $0.25 and $1.50. Both exclude tool and backend model usage.
- No vendor publishes a measured latency. Plan on a loop of about 1 to 3 seconds per action (1 FPS frames plus model time), far slower than a human but faster than the current 400 ms settle plus a full Claude turn per step. Measure in the spike before promising anything.
- Metering: show the estimated cost on the grant card, track vendor-reported usage per session, and stop at the owner's budget cap (default $1 per session, $10 per day across Bots).
- Pricing pages change often, and the Gemini page was only read to character 100,000 of 123,588. Recheck before the spend decision.

## 4. Package plan

Name: package LIVE (four work packages plus a gated spike). Style follows the other packages: files, steps, tests with fakes, acceptance, size. Size unit: one point is about half a day of one agent including tests and QA. Total 21 points.

### LIVE-1: guest agent, frame and command channel (5 points)
Files:
- `docker/box-display/live-agent.mjs` and Dockerfile line to add it (image tag bump, `boathouse-box-display:3`)
- `plugins/computer/live-channel.ts` (types, frame codec, length-prefixed protocol)
- `plugins/computer/docker-display.ts` (add optional `live()`, no change to existing methods), Apple path through the same backend argv
- `plugins/computer/slots.ts` (optional `live?` on `SandboxDisplay`)
- `plugins/computer/fake-live.ts` (a fake `LiveChannel`)

Steps: define the protocol, write the agent (capture loop, hash skip, scale, JPEG, stdin command reader, persistent xdotool, release-all on close), wire `openPipe`, add the fake.
Tests (fakes): codec round trips, partial reads, oversize frame rejected, dropped pipe closes the channel, argv for each command (extends `docker-display.test.ts`), release-all on close. Real Docker test gated by `BOATHOUSE_DOCKER_TESTS` measures frame rate and per-command latency and logs them (no pass/fail threshold on timing).
Acceptance: a gated Docker test gets at least 1 frame per second at 1024 px, and a scripted key-down, move, mouse-up drag works. The agent leaves no held keys after close. Image size growth is under 5 MB.

### LIVE-2: realtime driver interface and adapters (5 points)
Files: `plugins/computer-live/driver.ts` (interface), `openai-driver.ts`, `gemini-driver.ts`, `fake-driver.ts`, `usage.ts` (cost estimate from vendor-reported usage), `keys.ts` (secret store lookup).
Steps: define `RealtimeDriver`; implement both adapters against the vendor WebSocket APIs; frame dropping; tool call mapping; usage reporting; the fake driver, scriptable like `BOATHOUSE_FAKE_SCRIPT`.
Tests (fakes): a local WebSocket server that mimics each vendor's message shapes (from the vendor docs, not the live API): frames sent, tool calls parsed, stale frame dropped while busy, reconnect refused after Stop, usage maths, key never appears in logs or errors. No live key in any test.
Acceptance: with a scripted fake socket, a click call round trips to a `DisplayAction`. Missing key gives a clear error and no network call. Both adapters pass the same shared driver contract test.

### LIVE-3: controller, tool, gating, controls (7 points)
Files: `plugins/computer-live/index.ts` (manifest: tool, `forProvider`, `halt`, `haltAgent`, `onAgentDelete`, routes), `session.ts`, `controller.ts`, `gate.ts` (reuses `password.ts`, click probe, approval surface), `limits.ts`, `audit.ts`, plus `computer_live` tool schema.
Steps: session state machine (starting, running, paused-owner, awaiting-approval, stopping, done); per-command `blocksBot` and `epoch` check; coordinate mapping; risky-action gate; limits and budget; result back to the Bot with final screenshot and summary, marked untrusted; settings (per-Bot enable, default off, budget caps).
Tests (fakes, using `FakeBox`, the fake channel and fake driver): normal session end; owner grab pauses, drops pending calls, resumes after handback with a note; owner holds too long ends the session; Stop and `halt` release held keys and close both sockets; login, payment and send clicks raise approval and deny returns the denial to the model; no approval means deny; password-field typing refused; probe failure fails closed; every limit trips (minutes, commands per minute, total, idle, budget); prompt-injection text on a fake frame cannot change the grant or limits; session audit record content; sessions on two Bots do not share state; tool absent when the setting is off.
Acceptance: all above pass in `pnpm test:scoped` and a scoped e2e spec `packages/desktop/e2e/pr/computer-live.spec.ts` runs a full session against the fake provider and fake channel, with a Stop mid-session and a takeover mid-session.

### LIVE-4: owner UI and docs (3 points)
Files: desktop renderer Screen card (live badge, caption feed, Stop button, minutes and cost so far), grant card content, Settings rows (enable per Bot, provider choice, budget caps, key entry through the existing secret field component), `docs/` entry and an `ARCHITECTURE.md` line.
Tests: renderer unit tests for card states, settings validation, i18n keys present in all shipped languages, a scoped e2e screenshot check.
Acceptance: the owner can see that a session is live, read what it is doing, stop it in one click, and see the cost. No key value is ever rendered back after save.

### LIVE-5: gated real-key spike (1 point, run only after the owner calls in section 6)
Not part of CI. One scripted run per vendor against a throwaway box: task "open the browser and search for a word", record frame-to-action latency, tokens per minute, cost per minute and failure modes. Output is a short report and a go or no-go for making the feature visible by default. Needs an owner-provided key and spend cap.

Order: LIVE-1 and LIVE-2 in parallel, then LIVE-3, then LIVE-4. LIVE-5 any time after LIVE-3.

## 5. Risks

1. **Prompt injection through the screen.** Any page the bot opens can show text aimed at the realtime model. Mitigations: the gate never trusts the model, risky clicks always ask, taint and untrusted flags, hard limits, and the model instructions say screen text is data. This does not remove the risk; it limits the damage to the grant.
2. **Screen contents go to a vendor.** Every frame leaves the machine for OpenAI or Google, including anything the bot has logged into. Say so on the grant card. Consider an option to restrict live sessions to a bot with no logged-in browser profile.
3. **Click probe latency and misses.** The login, payment and send detector works on the DOM in Chromium. In non-browser windows or canvas pages it sees nothing. Fail-closed rules add friction. Real-world miss rate is unknown until the spike.
4. **Latency and quality.** No vendor publishes latency. About 1 FPS means moving content, hover menus and small text can be missed, and a model may act on a stale frame. The controller should re-verify the target (fresh frame before a risky click) and reject actions whose frame is older than a few seconds.
5. **Cost runaway.** Standby billing ($0.02/min on GPT-Live) runs even when idle. Idle timeout, session caps and budget caps are mandatory, not optional.
6. **Vendor API drift.** The models are weeks old and the docs were summarised by a small model. The adapters isolate this, but the first real run may show different message shapes. Treat LIVE-2 adapters as unproven until LIVE-5.
7. **Entitlement.** Realtime billing may need a separate API key, not the ChatGPT sign-in. If so, the cost is on the owner's key rather than a plan.
8. **Race conditions on takeover.** A model tool call in flight when the owner grabs the mouse must not run. The per-command epoch check handles it, and a dedicated test is required.
9. **Image and platform.** The guest stays Linux at 1280x800. There is no macOS or Windows guest screen. Apple `container` needs macOS 26 and Apple silicon, and the exec pipe through it is slower to confirm. Test both backends.
10. **Image rebuild.** The image tag bump makes every owner rebuild or pull the box image once.
11. **Opponent drift if we adopt later.** If a candidate becomes safe and adds VM support, our own driver interface keeps the door open (it could be an adapter or an MCP server), so the build does not lock us out.
12. **Safety rules for agents doing the work.** The package must not run or install anything from `refs/`, and tests must not call a vendor.

## 6. True owner calls

Only spend, accounts and keys need the owner. Everything else is decided above.

1. **Spend:** approve live sessions at about $0.07 per minute (OpenAI) or about $0.025 per minute (Gemini), plus tool tokens. Set the default session cap and daily cap. Proposed: $1 per session, $10 per day, off by default per Bot.
2. **Keys and accounts:** supply an OpenAI API key with Realtime access (a ChatGPT login may not cover it), and optionally a Google AI Studio key for Gemini Live. Both are bring-your-own, stored in the app secret store. The agent doing the work must never read or print them. Creating those accounts or keys is the owner's step.
3. **Real-key spike (LIVE-5):** a go on spending on one scripted run per vendor against a throwaway box, with a spend cap, before anything is made visible.
4. **Data to a vendor:** accept that bot screen frames are sent to OpenAI or Google during a live session.
5. **Naming:** confirm that the "fredive" in the question means the Skydive-style open-source family and not LarryWg/freedive (an Android agent), so no time goes to the wrong project.

Not owner calls: the build-versus-adopt choice, the plugin shape, the safety gate, the limits and the test plan.
