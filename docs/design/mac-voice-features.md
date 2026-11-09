# Mac voice features: evaluation and design

Status: design only, 2026-11-03, against `build` at a31fc1c9. No code in this change. Builds on `docs/voice.md`, `docs/PLUGINS.md`, `docs/HARDENING.md` and the agent gate (`packages/server/src/approvals.ts`, `toolpipeline.ts`, the `runTool` block in `loop.ts`).

Size: the recommended first batch (notch status, instant commands, dictate-anywhere) is about 2,000-3,000 lines including tests. All eight features together are about 6,000-8,000 lines. These are estimates from similar plugins in this repo, not measurements.

Paths below are relative to the repo root. `S/` is `packages/server/src`, `M/` is `packages/desktop/src/main`, `N/` is `packages/desktop/native`.

## Why

Boathouse already has more of this than the feature list suggests: fn-hold push-to-talk, an on-device wake word, a notch pill, meeting capture and a screen-capture overlay all exist. What is missing is reach. Voice mostly talks to the Boathouse chat, and every Mac action costs a full model turn. The goal is to make the Mac itself respond to voice in under a second without giving a Bot any route around the gate. One owner-only exception is proposed, the closed verb list in section 3, and it is Nate's call (D2).

## Summary

| Feature | Exists today | Value | Effort | Safety risk | Recommendation |
|---|---|---|---|---|---|
| Global push-to-talk | Yes: fn hold plus a fallback shortcut, but the audio path runs through the renderer | High | S | Low | Finish first; everything else depends on it |
| Notch status and live activity | Partly: voice and meeting state only | High | S-M | Low | Build, status first |
| Approvals in the notch | No | Medium | M | **High** | v1 shows a count and opens the full card. No approve button in the notch |
| Instant no-model commands | No | High | M | Medium | Build a closed verb list, push-to-talk only |
| Dictate-anywhere | No: dictation only reaches Boathouse | High | M | Medium-high | Build, with the renderer out of the text path |
| Local meeting notes | Partly: local transcription exists only as a fallback | Medium-high | S-M | Medium | Add a fail-closed local-only mode |
| Screen pointing | Capture exists, pointing does not | Medium | M | Medium | Build after the first batch |
| Learned replay shortcuts | No | Medium, uncertain | L | **High** | Build last, and only after the kernel flag and its test table land |
| Wake word | Yes, off by default | Low-medium | S | Medium-high | Keep off; tighten what a wake can do |

Suggested order: (1) push-to-talk audio path, (2) notch status, (3) instant commands, (4) dictate-anywhere, (5) meeting local-only, (6) wake word tightening, (7) screen pointing, (8) replay.

## Rules every feature follows

These are what the feature designs below are checked against. None of them relaxes anything that exists.

1. **Plugins only.** New work goes in `S/plugins/<id>/` and desktop plugins (`DesktopPlugin` in `packages/desktop/src/renderer/src/lib/pluginHost.ts`: `screens`, `settings`, `more`, `ipc`, `shortcuts`, `windows`). A core change must be a generic hook that any plugin could use, and it may only tighten the gate.
2. **A voice is not an approval.** Speech never answers a card. Today the voice thread only says "I need your approval on screen" (`noteVoiceApproval`, `S/plugins/voice/thread.ts:120`). That stays. A recording, a TV or a bystander can produce speech, and only a click or Touch ID on a card counts.
3. **The Bot gets no new route.** Any action the model can request is a `ToolDef` that passes through `runTool`, `gateDecision` and `Approvals.gate`. Owner-only actions in this doc are not tools, so the model cannot call them. A contract test checks this.
4. **`runOwnerTool` is not for speech.** The widget path (`S/toolpipeline.ts`, reached through `ctx.gate.runOwnerTool`) runs with `authorizedBy: 'owner'` and no card, because a click on a card is proof of the owner. Transcribed speech is not, so it must never call that path.
5. **The daemon deny list stays as it is.** `packages/daemon/src/deny.ts` refuses `osascript` with `System Events` or `keystroke`. New native abilities live in a narrow helper with a fixed set of operations, and shell access does not widen.
6. **Stop all reaches everything.** Each new process or job gets a `halt` hook and stops on `POST /api/stop-all` and its global shortcut.
7. **Local or hosted is stated, and local-only means local-only.** Each feature says where audio and text go. A local-only setting fails closed instead of falling back to a hosted provider.
8. **Settings use selects** for known sets (apps, displays, verbs), per `CLAUDE.md`.

## 1. Global push-to-talk

**Today.** `N/ptt/main.swift` is a listen-only event tap watching the fn key, and it prints `DOWN` and `UP`. When Input Monitoring is missing, `M/ptt.ts` falls back to a toggle on `Control+Option+Space` (`DEFAULT_VOICE_SETTINGS`, `packages/protocol/src/index.ts`). The helper never receives audio. The renderer owns the mic and sends PCM to `boathouse-stt.app` over IPC (`docs/voice.md`).

**Value.** High. It is the entry point for instant commands and dictation, and the only trigger with physical proof that the owner meant to speak.

**Effort.** S, plus one required change below.

**Safety.** The tap stays listen-only, so it cannot inject or swallow keys. The gap is that transcripts for commands and dictation should not travel through the renderer. A renderer bug (for example, script injection in rendered content) must not be able to fake "the owner said this" and reach a native action.

**Design.**

- Keep the `ptt` helper unchanged.
- Add a main-owned capture mode to the on-device speech helper: `N/stt` opens the mic itself for the duration of a hold and returns the transcript to the main process. Today it "never opens the mic", so this is a real change, and it needs the same usage string it already declares. Calls keep the renderer's echo-cancelled mic.
- Route on release: main receives the final transcript and passes it to the command matcher. A non-match becomes a normal Bot turn. In dictate mode it goes to the inserter (section 5).
- Show state in the notch pill while held, so a stuck key is visible.
- A maximum hold (default 2 minutes) ends the capture, so a stuck key cannot leave a mic open. Sleep or screen lock ends it too.

**Check first.** Measure on-device final-transcript latency. `docs/voice-latency.md` only measures the hosted path, and the targets below depend on this number.

## 2. Notch UI: status, live activity and approvals

**Today.** `N/notch/Sources/boathouse-notch/main.swift` is an accessory-app helper speaking JSON lines (protocol v1). `packages/desktop/src/renderer/src/lib/notch.ts` validates both directions and drops anything malformed, with text capped at 400 characters and control characters refused. It already shows voice level, mute and meeting state, and can send `mute`, `end`, `stop`, `openQuickChat`, `submit` and `open`. Macs without a notch use the `fallback` pill. Its window ids are excluded from meeting capture (`notchWindowIds`, `M/notchProc.ts`).

**Value.** High for status: seeing what a background Bot is doing without opening the app is the most visible gain per line of code.

**Effort.** Status is S-M. Inline approvals are M, and the effort is mostly in the safety work.

**Safety: status.** Low, but the pill is on screen in public. It shows a tool name and step count, never tool arguments. Arguments can hold private text.

**Safety: approvals.** High. Reasons not to approve from the notch:

- `HARDENING.md` H5 says a card shows raw parameters and never a model-written summary. A notch-sized view cannot show a long shell command, and truncating the part that matters defeats the card.
- The notch sits at the top edge of the screen where the pointer goes all the time. An expanding hit target invites accidental clicks.
- Fast approval trains the owner to approve without reading.
- The kernel already answers this question for the inbox: `inlineOk` (`S/approvals.ts:262`) permits inline buttons only on `box_shell`, `writes`, `subagent` and `automation_write`, and never on `host_*`, `outbound`, forced, strict or Touch ID cards.

**Design.**

- Add one generic field to `NotchState`: `run: { agentName, step, startedAt, pendingApprovals }`. The server publishes it over the existing hub, and the desktop notch plugin passes it through. The helper still only renders what it is given.
- v1: a pending approval makes the pill pulse and show a count. Clicking sends `open` and brings the full card forward. Today that op carries no fields, so an optional card id must be added to both validators. **No approve button.**
- v2, only if Nate wants it after using v1: Approve and Deny appear only when the server marks the card inline-eligible, using the `inline` field `Approvals.pending()` already publishes rather than a second list. A notch button is not the card, so this would be a named exception to rule 2, which is why it is a decision (D4). The helper emits `{op:'approve', id}` and holds no token. Main checks the id against its latest state, then calls `POST /api/approvals/:id/resolve` with the `actionHash` it holds. If the card changed, the existing 409 applies. A 400 ms arming delay after the card appears blocks a click that was already on its way. **Never** `always` or `always-chat` from the notch: `ctx.gate.settle`'s allow-once-or-deny limit is the right model.
- Validate new fields in `notch.ts` and in the Swift parser, as both sides do today.

## 3. Instant no-model commands

**Today.** None. `routeVoiceModel` (`S/plugins/voice/route.ts`) can pick a small model, but every request still costs a model call. `docs/voice-latency.md` measured model first-token medians of 1,052-1,940 ms on the fallback model it tested.

**Value.** High. Target: under 250 ms from final transcript to action, at zero cost, and working offline.

**Effort.** M.

**The decision this feature turns on.** These commands do not pass through the kernel gate, because no tool call exists and there is no Bot in the path. The argument that this is acceptable: a held key plus a closed verb list has the same authority as the keyboard shortcut for that action, and nothing the owner could not already do with one keystroke. The argument against: it is a new action path outside the gate. So the list has to stay small, and growth has to be a code review rather than a setting. See decision D2.

**Verb list (closed, in code, not configurable by a Bot):**

| Verb | Example | Implementation | Limits |
|---|---|---|---|
| Open app | "open calendar" | System app-launch API by bundle id | Resolved against an enumerated list of installed apps. No paths, URLs or URL schemes. Exact match, or one unambiguous match |
| Window move | "move window left", "full screen" | Accessibility API on the focused window | Fixed set: left, right, top, bottom, center, maximize, next display |
| Media | "pause", "next track", "volume down" | System media-key event | Fixed set. Works with any player |
| Search | "search for tide tables" | Default browser opens the owner's chosen engine | Engine from a select. Query is URL-encoded. This sends the words to that engine, so settings say so |

**Not in the list, ever:** close or quit, type, send, delete, pay, run, anything taking a free-text target other than search, and anything touching files. Those fall through to the model and hit the gate.

**Design.**

- A desktop plugin `commands` owns a pure matcher: `(transcript, installedApps) → command | null`. It uses exact grammar and no fuzzy scoring beyond the app-name match. Anything unsure returns `null` and becomes a normal Bot turn. Fall-through must be the common failure.
- A deny screen runs first. A transcript containing a word from the send, pay or delete families is never matched, which also covers mishearing "pay" as "play". The matcher runs in the desktop main process and cannot import server code, so the word list lives in `packages/protocol`. `skipFloor` (`S/feel.ts`) uses regexes over tool calls and has no word list or delete floor, so it cannot be reused directly. A test runs a fixed phrase corpus through the screen, and the screen is only a backstop: the closed grammar is the real limit, since an unmatched phrase never acts.
- New helper `N/act`, spawned only by main, takes **enumerated operations** over stdin: `window{position}`, `media{key}`, `paste{text}` (section 5). It has no shell, script or arbitrary key-combo operation. It is a separate binary from `ptt`, so the listen-only helper stays listen-only and only `act` needs Accessibility rights.
- Only push-to-talk triggers commands. A wake-word session cannot, because it has no physical attestation. Commands are not available while the screen is locked.
- Every command gets an audit row through a small server route using `ctx.audit`, and a notch line ("Opened Calendar") so a misfire is visible. Undo is deliberately omitted: every verb is trivially reversible by hand.
- The same abilities remain available to Bots only through the existing desktop-control tool (`S/plugins/computer/desktop.ts`), gated as `host_shell`. That path does not change.

**Red team.**

- *Audio played at the Mac while the key is held.* It runs at most one closed verb, and the owner is holding the key and sees the pill.
- *An app named to match a command.* Resolution is by enumerated bundle. Ambiguous names fall through to the model.
- *Renderer compromise.* The transcript does not pass through it (section 1), and the matcher runs in main. A contract test asserts no IPC channel reaches `act`.

## 4. Wake word

(Covered out of list order because it limits sections 3 and 5.)

**Today.** It exists. `N/wake` runs on-device and matches "Hey Boathouse" (`M/wake.ts`). `wake` defaults to `false` and is documented as starting an always-listening call (`packages/protocol/src/index.ts`). It starts only when the setting is on (`M/voiceInput.ts`). Audio for the phrase stays on the Mac.

**Value.** Low to medium on a laptop, where a key is within reach. Better for hands-busy use across the room.

**Effort.** S.

**Safety.** The requested default (off) is already in place and must stay. Risks: a false wake opens a live mic, the following audio may go to a hosted transcriber, bystanders get recorded without knowing, and anyone in the room gains a voice channel to the Bot. I did not find code that pauses the helper on screen lock, so that needs checking.

**Design.** Keep it, and tighten it:

- A wake opens a **bounded** session: visible pill, audible chime, 10 seconds with no speech closes it. It does not stay always-listening.
- A wake session gets no instant commands and no dictation. Its transcript is a normal Bot turn, so the normal gate applies. Since a voice is not an approval, a bystander can start a conversation but cannot approve anything.
- Stop on screen lock and while a meeting is recording. Resume only when the setting is still on.
- Prefer on-device transcription during wake sessions, and say which is in use.
- Turning it on shows a one-time explanation of what stays local and what does not.
- Test: run a negative audio corpus (podcast, meeting, TV) and record false wakes per hour. The helper's existing `STATS` lines give CPU and memory cost. Do not recommend enabling it until those numbers exist.

## 5. Dictate-anywhere

**Today.** Dictation fills the Boathouse composer. Nothing in the desktop app posts key events or pastes into other apps. The only route into other apps is the gated desktop-control tool.

**Value.** High: an everyday use unrelated to the agent, and a good reason to keep the app running.

**Effort.** M.

**Safety.** Medium-high. This is the most dangerous primitive in this doc, since it means "put arbitrary text in whatever has focus". If a Bot or a compromised renderer could reach it, it could type into a terminal.

**Design.**

- Desktop-only plugin `dictation`, not a server tool. **No `ToolDef` exists**, so the model cannot request it.
- Trigger is a distinct gesture from commands (double-tap fn then hold, or a separate shortcut, Nate's choice in D5), so a dictated sentence cannot run as a command and a command cannot be typed.
- Pipeline in main only: `ptt` → main-owned capture → on-device transcript → `act.paste`. **There is no renderer IPC channel for insertion.**
- Capture the frontmost app and focused element at key-down. Re-check immediately before the paste, not only at release. If focus moved, do not insert. Put the text on the clipboard and show "Copied, focus changed" in the pill. A very small window remains between that check and the paste event.
- Refuse when secure input is on (`IsSecureEventInputEnabled`, password fields). Do not offer a way to override this.
- Insert by writing to the pasteboard, posting the paste shortcut, then restoring the earlier pasteboard contents. Mark the pasteboard item transient so clipboard managers skip it. Never add a Return key.
- Remove control characters and **all newlines** from the transcript, in every app. A newline could submit a form or run a shell line. No list of terminal apps is used, since a list would miss an unlisted terminal or one embedded in an editor. Text pasted without a newline waits for the owner to press Return. Multi-line dictation loses its line breaks, which is the accepted cost.
- No transcript is saved by default. Model cleanup is off by default, and when on it uses the local provider unless the owner picks otherwise.
- On-device transcription is the default. A hosted transcriber is an explicit choice, since dictated text can be anything.

**Permissions.** Accessibility, for `act` only. The existing probe in `M/permsProbe.ts` can report it.

## 6. Learned replay shortcuts

**Today.** None. Routines (`S/plugins/routines`) and skills (`S/skills.ts`) are model-driven and do not record steps.

**Value.** Medium and uncertain. It replays exact steps for a repeated chore with no model cost. But each step asks for a click (required below), so long shortcuts will be tedious. That tedium is the cost of the rule, and it is a reason to check demand before building.

**Effort.** L, with one kernel change.

**Safety.** High. A shortcut is saved authority, which is exactly what a standing approval is, and one that an injected step could get saved into. **Requirement: every replayed step goes through the kernel approval gate, with no standing approval of any kind.**

**What the current gate would waive.** A plain replay through `runTool` is not enough. These paths would each let a replayed step run without a card:

| Waiver | Where | Why it would break the rule |
|---|---|---|
| Open plan runs reversible steps | `gd.kind === 'plan'`, `S/loop.ts` | Runs without asking |
| Bot decides | `gd.kind === 'decide'`, `S/loop.ts` | Runs without asking |
| Always-allow or auto-review surface | `decide()` inside `Approvals.gate`, `S/approvals.ts:74` | Runs without asking |
| One Mac approval per chat | `macAllowed`, `S/loop.ts` | First card covers later `host_*` calls |
| Standing "Always allow" | `allowTools`, `standing` | That is a standing approval |
| Task grant, including `source === 'task'` | `def.taskGrant`, `taskOk` | Owner-minted waiver |
| Tool-defined skip | `def.skipApproval` | Waives the prompt |
| Always approve in this chat | chat rules, `S/approvals.ts` | Standing approval |
| Auto mode and its cached allows | `S/automode.ts`, `autoV` in `Approvals.gate` | Classifier instead of a person |
| Skip permissions | `p.skip`, `S/approvals.ts:365-372` | Waives force and strict cards too; only floors survive |
| Deck sandbox | `deckAutoAllow` | Runs without asking |
| Tool with no gate surface | `gateSurface` undefined, `S/loop.ts:1618-1619` | Skips the whole gate block, so even a read would run uncarded |
| Plan dedupe of an irreversible step | "Already done in this plan", `S/loop.ts:1613-1616` | Not a waiver, but the step silently does not run and reports done |

**Kernel change (generic, tighten-only).** Add a run option `everyCall: true` on the `runTool` path:

- It gives a tool with no surface a gate surface, so it enters the gate block at all (`writes` is the existing fallback for planned steps).
- **It denies first if the surface mode is `blocked`.** This must be an explicit check, because `strict` maps a blocked mode to `needs-approval` (`S/approvals.ts:404`), which would turn a blocked surface into an approvable card. Plugin policy `block` and a halted run also still win.
- It is otherwise checked before `gateDecision`'s result is used. It forces the `gate` branch with `force: true`, `strict: true`, `skip: false`, `grant: false`, `chatRule: false`, `remember: undefined` and no `coalesce`, so each step shows its own card. It bypasses `macAllowed`, `standing`, `taskGranted`, `def.skipApproval`, auto-mode vetting and `deckAutoAllow`, and it skips the plan dedupe.
- A step whose tool has `callsTools` or the `subagent` surface is refused when saving and when running. Its inner calls would otherwise run outside the per-step rule.
- It requires `source === 'user'`. Unattended runs refuse the whole replay before the first step, so a shortcut cannot be a routine step.
- Only a card click produces `authorizedBy: 'approval'`, which the daemon's own check already requires on `ask` (`packages/daemon/src/permission.ts`).
- Touch ID is the optional stronger setting for a shortcut, per step.

**Plugin `replay` (server).**

- **Saving is explicit.** After a turn finishes, the owner clicks "Save as shortcut" and sees the exact list of steps. Optionally the plugin suggests saving after repeated patterns, but it never saves on its own.
- **Stored form:** `{ name, schemaVersion, steps: [{ tool, schemaHash, input, slots? }] }`. Values marked by `auditRedact` are not stored. They become slots the owner fills at run time. Vault placeholders stay placeholders, and the vault's own gate runs per use.
- **Tainted turns.** If the source turn read untrusted content (`turn.sources`), the save dialog says so and highlights steps after the first taint, because an injected step could otherwise become permanent. Default is not to save those steps.
- **Running.** A scripted run with no model in the loop, using a new generic `loop.runScripted({ agent, steps, everyCall: true })`. Transcript entries, audit, `guard` and Stop all behave as in a normal turn.
- **Each card** is titled "Step 3 of 7: <shortcut>" and shows raw parameters per H5. The action hash binds the card to those exact parameters, as it does today. It offers Approve and Deny only. The request to start the shortcut is not an approval for any step.
- **Stop on divergence.** A deny, a failed step, a changed `schemaHash` or a missing target stops the run. There is no retry and no model repair.
- **Desktop control steps.** Saved accessibility refs go stale, and `rememberSnapshot` correctly rejects them. A step stores role and name, re-snapshots at run time, and needs exactly one match. The card shows the resolved element. Zero or several matches stop the run.
- **Editing** needs the owner principal (`denyNonOwner`). No tool lets a Bot create, edit or start a shortcut in v1.
- A long shortcut should be shortened rather than given a bulk approve. There is no "approve all remaining" button, by design.

**Tests that must exist before this ships.** Extend `S/approvaltable.test.ts`: for every waiver row in the table above, with `everyCall` set, assert a pending card with no always option. Include a Skip-permissions Bot, a granted tool, a chat rule, an approved Mac chat, an open plan and a tool with no surface. Add a **blocked surface, which must deny with no card**. Assert that a plugin cannot turn the flag off, and that an unattended source refuses.

## 7. Screen pointing

**Today.** `M/overlay.ts:75` can already capture a screen on a shortcut (the `screen` command) and handles the Screen Recording denial. Nothing draws on the screen for the Bot or sends a pointer location.

**Value.** Medium. "What is this?" with the pointer on something, and "Where do I click?" answered by a highlight, are both strong demos and useful for unfamiliar software.

**Effort.** M.

**Safety.** Medium. The risks are capturing private content, instructions embedded in a screenshot, and a Bot visually steering the owner toward a dangerous button.

**Design.** Plugin `pointing`, with two independent directions.

- **Owner points.** Holding push-to-talk with a modifier takes **one** capture at release, plus the pointer location and a crop around it. A thumbnail shows in the pill with a two-second cancel before it leaves the Mac. It is one-shot, with no continuous capture. It excludes Boathouse's own windows. Meetings already pass an exclude list for the notch (`notchWindowIds`), and this extends that idea to every Boathouse window. The image attaches to a normal turn, and the turn is **marked untrusted**, so the existing taint rule forces a card on any outbound call that follows.
- **Bot points.** A tool `screen_point { x, y, w, h, label }` draws a click-through, always-on-top highlight for a few seconds. It changes nothing on the Mac and accepts no click parameter. It goes through the gate like other tools, on an appropriately low surface, since it only draws.
  - The label is rendered as plain text with a fixed prefix ("Boathouse suggests"), so that it cannot pass as system UI.
  - On a tainted turn, a highlight appears with a warning that the suggestion came after reading untrusted content. A poisoned page could otherwise point the owner at "Allow".
  - Highlights never appear in the same turn over a permission dialog if the Bot cannot verify what is under them, so the plugin checks the frontmost app against system-dialog owners and declines.

**Hosted note.** The image goes to whatever model the Bot uses. A local-only Bot has to be able to take images, otherwise the plugin says so and refuses.

## 8. Local meeting notes

**Today.** The `meetings` plugin records, transcribes through the `transcriber` slot, diarizes locally, and writes notes. `docs/local-fallbacks.md` shows local transcription runs when there is no hosted key. The recording pill, the "tell participants" reminder and the no-audio-kept default are already there (the meetings design spec, `2026-10-22-meetings-design.md`).

**Value.** Medium-high. Meetings are the most sensitive audio on the machine, and local is the case where privacy is the feature.

**Effort.** S-M. Most of the parts exist. What is missing is a guarantee.

**Safety.** The gap is the *fallback*. Local is a fallback when hosted is unavailable, not a promise. Several defaults in `DEFAULT_MEETING_PREFS` (`summary`, `liveExpand`, `liveAnswers`, `autoAnswer`) can call a hosted model. Also, `S/plugins/meetings/diarize.ts` computes voiceprints, which are biometric data about other people. Check that their retention and consent treatment is deliberate.

**Design.**

- Add `localOnly: boolean` to meeting prefs, surfaced as a clear per-meeting choice and as a default.
- When on, every step resolves to a local provider or **fails closed with a visible message**, with no hosted fallback:
  - The `transcriber` slot is pinned to the local provider.
  - Notes, summary, live expansion and live answers use the `local` provider, or switch off with a note.
  - `meeting_*` tools remain usable by Bots, and their results are already `untrusted`. Add a warning on the tool result when a hosted-model Bot reads a local-only meeting, or block it (D7). Otherwise a local transcript leaves the Mac at the next question.
- The pill says "Local only" while recording.
- A test with the network stubbed to throw runs a full fake meeting and asserts zero outbound requests. That test is the guarantee.
- Voiceprints: off in local-only mode unless the owner turns them on. Delete with the meeting. Do not reuse across meetings without an explicit setting.
- Consent stays on the owner. Keep the "tell participants" reminder and do not add silent auto-record. Recording laws vary by place, which is worth one line in the UI.

## Native helper summary

| Helper | Today | Change | Privilege |
|---|---|---|---|
| `N/ptt` | Listen-only fn tap | None | Input Monitoring |
| `N/stt` | Speech on PCM from the renderer | Add main-owned mic capture for holds | Mic, speech |
| `N/act` | Does not exist | New: enumerated window, media and paste operations | Accessibility |
| `N/notch` | Pill for voice and meetings | Add run state and pending count | None |
| `N/wake` | Wake phrase | Bounded session, stop on lock | Mic, speech |

Packaging: `act` must be added to the explicit binaries list in the desktop packaging config (see `docs/shipping.md`) so it is signed. Plan a manual device test for these flows as well, because macOS permission prompts and real focus changes are outside what a scripted run exercises.

## Verification plan

- `contract.test.ts`: no `ToolDef` reaches `act`, dictation or instant commands. No renderer IPC channel reaches `act`.
- `approvaltable.test.ts`: the `everyCall` matrix from section 6.
- Matcher: table tests, including near-homophones ("pay" and "play") and unknown app names, all falling through.
- Meetings: the network-stub local-only test.
- Measurements to collect before promising numbers: on-device transcript latency, end-to-end command latency, wake false-positive rate and helper idle cost.

## Decisions for Nate

| # | Decision | Recommendation |
|---|---|---|
| D1 | Start with the recommended order, or lead with something else? | Recommended order. Notch status and instant commands show value fastest |
| D2 | Are instant commands allowed outside the gate, given a held key and a closed verb list? | Yes for the four verb families above, with growth only by code review. If no, each needs a card and the "instant" part is lost |
| D3 | Search verb: which engine, and is sending the query acceptable? | Owner picks from a select; the settings row names where queries go |
| D4 | Approvals in the notch | No in v1 (count and open only). Revisit v2 after real use, and even then only on `inlineOk` cards |
| D5 | Dictation gesture, and the newline rule | Separate gesture. Remove newlines in every app, with no terminal list, and accept losing line breaks |
| D6 | Build replay at all? | Decide after the first batch. Each step asks for a click, so ask whether you would use that before paying for the kernel change |
| D7 | A hosted-model Bot reading a local-only meeting | Block by default, with a per-call card to allow. A warning alone lets the transcript leave |
| D8 | Should voiceprints stay on by default? | Off in local-only mode. Review the default for normal mode as well |
