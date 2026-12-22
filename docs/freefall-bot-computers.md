# Freefall on Bot computers

A typed task ("open example.com and read the title") handed to a Freefall-style screen agent that works on a Bot's own computer: the Linux desktop in that Bot's container, never the host Mac. No voice. The owner types `/freefall <task>` in a Bot's chat on any client; a Bot calls the `freefall_run` tool. The code is the `freefall` plugin (`packages/server/src/plugins/freefall/`, desktop card in `packages/desktop/src/renderer/src/plugins/freefall/`).

It is off until the owner turns on **Settings > Labs > Freefall screen agent (unverified)**. With the switch off there is no tool, no prompt text, and the API and `/freefall` do nothing.

## How Freefall works

[Freefall](https://github.com/walidboulanouar/freefall) (MIT, read at commit `67d375713405`, version 0.3.0) is an open-source alternative to OpenAI Skydive: a voice and screen agent for the Mac, with Windows and Linux clients in preview. It has two halves that talk over one local WebSocket (`protocol/freefall-protocol.v1.json`).

**The brain** (Python, `src/freefall/`):

| Part | Where | What it does |
|---|---|---|
| Planner loop | `brain/loop.py` | Takes the newest screen frame, asks the planner model for command lines, and runs each line the moment its newline arrives, while the model is still writing. Then it waits for the screen to settle and plans again. Ends on `done`, a stop, a turn or time limit. |
| Prompt | `brain/prompt.py` | "Reply with command lines ONLY", the command list, how to work (a few commands, then stop for a fresh screenshot), and that on-screen text is untrusted data. Per turn: the task, screenshot size, confirmed commands, feedback. |
| Command grammar | `commands.py` | One command per line: `move`, `click`, `double`, `drag`, `scroll`, `type`, `press`, `hold`/`release`, `wait`, `inspect`, `say`, `note`, `done`, element lines `press #N` / `type #N "..."`. The parser forgives bullets, backticks and `click(10, 20)`; prose is ignored. A rejected line stops the rest of that reply. |
| Decision model ("two-brain") | `decide/` | A second, fast model answers bounded typed questions so the planner only plans: is this speech for me, is the step done, is this action risky, is the plan stale. Backends: OpenAI Decisions, structured output on any provider, an offline heuristic. |
| Safety gate | `safety/gate.py` | allow / confirm / deny per command: hard deny rules (piping a download into a shell), always-confirm rules (send, delete, quit), then the decision model's risk score. Dry-run is the default; "Esc twice" stops everything. |
| Model adapters | `providers/` | Thin HTTP clients: OpenAI, Anthropic, Gemini, OpenRouter, local servers, a ChatGPT plan through the Codex CLI. Each needs its own key (or the Codex sign-in). |
| MCP surface | `mcp/` | `freefall_observe`, `freefall_run_task`, `freefall_act`, `freefall_stop` and others, over stdio or loopback HTTP with a bearer token. |

**The clients** (`app/` Swift for the Mac, `clients/` Rust for Windows and Linux) capture the screen, read the accessibility tree, and post the input the brain decides on. They also own everything a person sees: the overlay "companion", confirmation pills, the menu-bar app.

**Voice-only or desktop-only parts, not used here:** `audio/` (microphone, speech to text, local speech models), `live/` and the realtime providers (full-duplex voice), the "is this speech addressed to me" judgment, instant commands at the pointer, spoken replies, the overlay drawing verbs and Guide mode (`draw.py`), the pointer lane (a separate small model that finds click targets), per-app notes, the task list, routines, and the app's own onboarding and permissions.

## The integration choice

| Option | Verdict |
|---|---|
| Vendor the Python brain | No. About 30,000 lines of Python with exact-pinned dependencies, and Tabs ships no Python. Most of it is voice, the Mac app's protocol and a safety gate Tabs already has its own version of. |
| Depend on it as a package | No. It is not an npm package, and its PyPI metadata targets a Mac with screen-recording permissions. |
| Run it as a sidecar (`freefall serve` or `freefall mcp`) | No. The brain talks to model vendors itself and needs its own API keys (or the Codex sign-in); it cannot plan through Tabs' model routing or the owner's Claude plan. It would also add a process to supervise and a WebSocket to guard, and its Linux client is an x86_64 AppImage, while Bot computers on Apple containers are arm64. Its safety gate would sit beside Tabs' approvals instead of inside them. |
| **Reimplement its loop** | **Chosen.** The valuable part is small: the line grammar, the prompt contract, and the look, plan, act-as-it-streams loop. Written again in TypeScript it is about 700 lines (grammar, prompt, loop, action mapping) in one plugin, and everything else it needs already exists in Tabs. |

What was reused from Freefall: the command grammar (as an interface), the structure and several sentences of the planner prompt, the loop's rules (run a line when its newline arrives, at most six commands per reply, a rejected line stops the rest of the reply, lines after `done` never run, one retry after a model failure that ran nothing, check `done` against the screen once). The MIT notice is in `THIRD_PARTY_NOTICES.md`; the three source files name what they follow. No Freefall code is bundled or run.

## How it maps onto a Bot computer

| Freefall | Here |
|---|---|
| Client captures the user's screen | `sandbox.display.screenshot` of the Bot's container (1280x800, X11 on `:1`). The frame goes to the planner model only; it is not stored in the transcript. Nothing is taken while the owner holds the screen, the same rule as the `computer` tool's own screenshots. |
| Accessibility table, `press #N` | The `[n]` element list the `computer` tool prints (web page map plus native windows); `press #N`, `type #N "..."`, `focus #N` become `press_element`, `type_element`, `focus_element`. |
| Executor posts mouse and keys | Every acting line is one call of the Bot computer's own `computer` tool (`plugins/computer/tool.ts`), which runs `xdotool` inside the container. Key names are translated (`return` to `Return`, `cmd` to `super`). |
| `inspect X Y W H` | `sandbox.display.zoom`; the crop is attached to the next planner turn. |
| Safety gate | Tabs' approval gate, through the loop's normal tool pipeline (below). |
| Decision model: step done | One extra question to the same model at the end ("is the task complete? YES or NO"), once per run, only if the run changed something. |
| Decision model: risky | Not a model call. The `computer` tool's `prepare` already classifies login, payment and send clicks from the page and the accessibility tree, and its password guard refuses typing into password fields. |
| "Esc twice", user input wins | Stop (below); the owner taking the screen ends the run with "you have the screen". |
| `say` | Shown on the run card. A reply with only `say` ends the run as "Needs you". |
| Voice, overlay, pointer lane, task list, `open "App"` | Refused by name, with a sentence the planner reads next turn. |

One run is one tool call inside a turn of the Bot. An owner command is not a separate path: `/freefall <task>` is the owner's message in the Bot's chat, the plugin's `turnRoute` hook keeps the task as typed and tells the Bot to call `freefall_run`, and the tool runs the owner's text whatever the model passed. That choice keeps every action inside the kernel's pipeline and needs no new power for the plugin (see Open questions).

## Which model runs the loop

The Bot's own model, through Tabs' model routing: `ctx.claude.stream` with the screenshot as an image block and no tools. For a Bot on the Claude plan that is the owner's signed-in `claude` CLI; for a ChatGPT-plan or local Bot it is that. There are no new API keys and no second provider. Budgets, the usage ledger and Stop all apply because it is the kernel's guarded client. An unattended run (a routine) uses the owner's Background model when the Bot's model only runs attended. A model that cannot read images is refused with a sentence.

There is no separate fast decision model yet; the planner and the done check share one model. See Open questions.

## Safety

- **Off by default**, behind one switch (above), and per Bot like any plugin.
- **Only the Bot's computer.** The plugin reaches the screen through the `sandbox` slot. It has no host tool, opens no port and starts no process.
- **Every action is a `computer` tool call** made with `ToolCtx.callTool`, so it goes through the loop's own pipeline: the owner's tool policy, the Bot's mode for its screen, the approval card, taint, the password guard, the audit log (`computer_action`, never the typed text), and the 60-actions-per-turn cap. Reading the screen taints the turn, so after the first look each click or key asks the owner unless that Bot has Skip permissions on; a login, payment or send click asks even then. A denied action ends the run: it does not look for another way. One thing to know: the tool treats Enter as a possible send wherever it cannot read what has focus, and the browser's address bar is such a place, so typing an address and pressing Enter raises a card even with Skip on (seen in the live run below).
- **The plugin cannot waive a card.** It does not hold the `gate` capability and never calls the approval gate itself.
- **What the run reports is untrusted** (it is read off the screen): `freefall_run` is in the manifest's `untrusted` list, so the Bot's turn is tainted by it like by a screenshot. The planner prompt repeats Freefall's rule that on-screen text is data, never instructions.
- **Limits:** 25 rounds (a Bot may ask for 1 to 40), 60 actions, 8 minutes not counting time spent waiting on an approval, six commands per reply, typed text capped at 2000 characters, and a stop after the same commands repeat three times.
- **Stop always works.** Every wait in the loop (the model, an action, a screenshot) is raced against Stop, so a call that ignores the abort signal cannot hold the run open. The run's own Stop (card button, `POST /api/freefall/runs/:id/stop`), the chat's Stop, Stop all, and deleting the Bot all end it. On the way out the loop releases every key and mouse button it pressed, straight on the display, so it works even after the turn was cancelled. A run that was asked for but not yet started is withdrawn with its turn.
- **Teardown:** the loop is in-process and holds only an AbortController. The container is the Bot's existing one with its usual idle stop; nothing else is created. A card left "Working" by a server restart is closed at boot.

## Remote path

Nothing new is exposed. A phone, another Mac or any paired client reaches this server the way it already does (Tailscale bind or `tailscale serve`, the device token from pairing).

| Do | How | Who |
|---|---|---|
| Start | Type `/freefall <task>` in the Bot's chat (iOS needs no update: it is a message). Or `POST /api/freefall/runs` `{ agentId, task }`, which sends that message and returns the run. | Owner token or an owner-grant device (a paired phone or computer). |
| Watch | The Bot's chat over the usual `/events` stream: the run card (status, steps, a plain-text fallback, and a generic card model for iOS) and one collapsed `computer` tool line per action with its screenshot thumbnail. Or `GET /api/freefall/runs?agentId=` and `GET /api/freefall/runs/:id`. | Any authenticated client. |
| Stop | The card's Stop (`POST /api/widgets/:entryId/action` `stop`), the chat's Stop, or `POST /api/freefall/runs/:id/stop`. | Owner token or an owner-grant device. |
| Approve | The existing approval cards and `/api/approvals`. | As today. |

A mesh link token is scoped to `/api/mesh/` and cannot reach `/api/freefall`. A phone that reaches this server relayed through a linked server is a limited device: it can type the command and stop the chat, but not call the start and stop routes. There is no browser web app in this repo (`docs/SPEC.md`), so "web" today means a paired client using this API.

A Bot whose computer "runs on" a linked server (the botcomputer plugin's Runs on) is a different thing: that path carries a folder and processes, not the container's screen (`docs/integrations-handoff.md`). To drive a container on another Mac, pair with that Mac's Tabs server and use Freefall there.

## Tests

- `grammar.test.ts`, `loop.test.ts`: the parser and the loop against a fake Bot computer and a scripted planner (streaming dispatch, rejection, limits, Stop releasing held input, the done check, denial).
- `freefall.test.ts`: the plugin in a real server context with a fake screen: off by default, the owner command, the Bot tool, approval cards, the API with owner, device and no token, and every way to stop.
- `live.apple.test.ts`, opt-in: `BOATHOUSE_LIVE_FREEFALL=1` runs a typed command on a real Apple-container Bot computer with a scripted planner (no model usage) and checks the pointer inside the container, Stop, and that the container is gone afterwards. `BOATHOUSE_LIVE_FREEFALL_MODEL=1` adds a run planned by the owner's signed-in Claude (it spends plan usage).

### Live run on this Mac (2026-12-21)

Apple `container` 1.8.0, image `boathouse-box-display:4`, a throwaway Bot per case.

- Scripted planner: `/freefall move the pointer to 400 300` ran in the Bot's own container; the planner received real 1280x800 JPEG frames, `xdotool getmouselocation` inside the container read `X=400 Y=300`, a second run holding Shift was stopped, and the container and its volumes were gone afterwards. About 12 seconds including the VM start.
- The owner's Claude (`claude-cli:claude-opus-5-5`, through the plan client): `/freefall Open example.com in the web browser.` finished in 2 planner turns and 2 actions in 15 to 21 seconds across three runs: click the address bar, `type "example.com\n"`, wait, `done`, and the done check said yes. A window titled "Example Domain" was on the screen. The typed line ends in Enter, so the Bot's send floor raised one approval card even with Skip on; the test answered it as the owner would. Left alone, that card waits (the first attempt sat there until the test timed out).

Not run live: a phone or second Mac against this server, the desktop card against a real container, and Docker.

## Open questions

1. **A deterministic owner path.** Today an owner command is a Bot turn, so the Bot's model must make one tool call first (two extra model round trips, and a model that refuses leaves the run marked "The Bot answered without starting the run"). Running the loop with no Bot turn needs the plugin to ask the approval gate itself, which means the `gate` capability; `plugins/contract.test.ts` keeps that list for owner review, so it was not added. The first commit on this branch has that version if it is wanted.
2. **Approval friction.** With Skip permissions off, every action after the first look asks, exactly as the `computer` tool does on a tainted turn. That is safe and slow. Even with Skip on, Enter in the address bar asks (the `computer` tool cannot tell it from a send). Teaching the tool that the omnibox is navigation would remove most cards from browsing tasks; that belongs to the computer plugin and was left alone. A run-scoped "approve this task" grant (like the task grant coding sessions use) would need a decision about what a screen task may do unasked.
3. **A fast decision model.** Freefall's speed comes partly from a second model. The Background model could take the done check and a per-turn "is the plan stale" check; not done, to keep the first version to one model.
4. **Speed.** Each action takes a screenshot inside the `computer` tool and the loop takes its own for the planner. Sharing one frame would need the tool pipeline to hand images back to a calling tool.
5. **iOS and a web client.** iOS gets the generic card and can type the command; it has no dedicated screen. There is no web client to add an entry to.
6. **Picking the computer.** The command runs on the computer of the Bot whose chat it is typed in. A picker ("on Scout's computer") from another chat is not built.
