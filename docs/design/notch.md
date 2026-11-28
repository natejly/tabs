# The notch crew

The notch answers, at a glance, who is working, who needs the owner and who just finished, and lets the owner jump to that chat, stop a run, and see and drive voice. Each active Bot is its Crewmate (a shape with eyes, see the Crewmate engine in `renderer/components/crewmate`), drawn in the outline variant on the black notch. It is a desktop plugin (`src/main/notchPlugin.ts`, `src/renderer/src/plugins/notch`) around a Swift helper (`native/notch`). Off by default: Settings > Appearance > "Show Bots in the notch".

![Needs you](notch/collapsed-crew.png)
![Working](notch/collapsed-drive.png)
![Done](notch/collapsed-done.png)
![Expanded](notch/expanded-crew.png)
![Finished](notch/expanded-finished.png)
![Call](notch/expanded-call.png)

Rendered offscreen with `pnpm --filter @boathouse/desktop notch:preview` (fixtures in `native/notch/fixtures`). The live window is hidden from screenshots (`sharingType = .none`), so this is how the look is checked.

## Protocol v2

JSON lines over stdin and stdout, validated on both sides (`src/renderer/src/lib/notch.ts`, `Sources/NotchCore/Wire.swift`). Every message carries `"v": 2`. A line with another version is dropped by main and makes the helper hide and show nothing until a valid v2 `state` arrives, so a v1/v2 mismatch fails safe.

Main to helper: `state`, `settings`, `reply`, `flash`, `status`, `quit`.

```
state { voice, meeting, crew }
  voice   { mode: off | listening | speaking | call | dictating | wake-armed, muted?, level? 0..1, partial? <= 80 chars }
          call only, all optional: { phase: listening | thinking | speaking | ended, name, shape, color #rrggbb, caption <= 80 chars, startedAt }
  meeting { recording, transcribing, startedAt }
  crew    [ <= 6 of { id, name, shape, color #rrggbb, mood: idle | working | waiting | error | done,
                      state: needs | error | running | done,
                      phrase <= 60 chars, startedAt, endedAt, workers, approvalId, approvals } ]
```

`shape` is a Crewmate shape id (squircle, circle, pebble, triangle, drop, flower, hex, blob) and `color` its palette hex, both from the Bot's `avatar.mate` or derived from its id (`mateFor`); `mood` follows the state (running = working, needs = waiting, error, done). Main validates all three. The helper decodes them with defaults so an older sender still renders: no `shape` is a squircle, no `color` is lavender (or the v1 `avatar.color`), no or unknown `mood` is the mood of `state`.

A call that names its Bot (`shape` and `color`) is drawn as that Bot's Crewmate instead of the crew: collapsed, the Crewmate alone in the left ear (20 pt) in the mood of the phase (listening and thinking: thinking face, speaking: happy, muted: sleepy, ended: done) with level bars in the right ear (the Bot's color while you talk, green while it talks, gray when muted or ended); expanded, a 36 pt Crewmate, the Bot's name, status and call clock, bars, Mute and End (the Bot's color) and a caption line (what the Bot is saying, else what was heard, else the plain state). `ended` holds for 2 s after hang-up ("Call ended"), then the voice section goes off and the notch shrinks. Senders without these fields still get the plain voice block. The mapping is `CallLook` in `Sources/NotchCore/Layout.swift`.

Helper to main: `ready`, `mute`, `end`, `stop` (meeting), `openQuickChat`, `submit`, `open{id?}` (the approval card, or Inbox), `openBot{id}`, `stopBot{id}`, `openInbox`. There is no approve or deny from the notch.

## Crew states

Derived in main by the pure `deriveCrew` (`src/main/notchCrew.ts`) from the main-process SSE client (`agent`, `entry`, `task` and `activity` channels). Priority is needs > error > running > done, then most recent; at most 6.

- running: a live turn or any running subagent, shell or CLI task. `workers` counts those tasks. `phrase` is the live activity line, else the plain step for the current tool, else "Thinking"; never a raw tool id.
- needs: pending approvals; `phrase` is the approval title.
- done: a run over 20 s ended; shown for 2 minutes or until the chat is opened.
- error: the turn ended with an error entry; same 2 minutes.

The `activity` line costs a summary call on the server, so main asks for it only while the notch is on. `state` pushes are throttled to 5 a second and sent only on change.

## Collapsed and expanded

Left ear: up to three 16 pt Crewmates overlapping like a crew, "+N" past that, each in its mood (the first, by priority, sits on top). Right ear: one indicator by priority: "Needs you" in butter with the approval count (an approval waiting beats everything but a flash or status), voice bars, meeting clock, then "Working" with the number of Bots working, then "Done" (or "Error") while a finished card is on show. Idle collapses the notch to its hardware size.

Motion is cheap and calm: closed-form in time (no simulation state), drawn with a `TimelineView` at 15 fps in the ears and 30 fps in rows, which exists only while the notch is on screen. Every character breathes and blinks. Working does a small stroke rhythm (squash, rise, lean every 0.6 s). Done hops once when the mood begins, then rests with happy crescent eyes. Waiting wiggles and error shakes in a short burst on entering and then every 7 s and 10 s (error at half strength after the first) for as long as the card is on show, which ends when the owner opens that Bot. Only those two moods nudge. Reduce Motion: still poses and moods (eyes and the red "!" carry the meaning), no loops, no spring, rows appear instantly.

Geometry is a port of the app engine at its smallest tier: the same polar radius per shape, the same blur for the corner shapes, Catmull-Rom to Bezier through 28 body points, and the same per-mood eye recipe as filled paths on 20 points (pill, happy crescents, focused narrow, waiting, angry lids). Differences: no spring morph between moods (a mood change is a cut), no wobble or particles at this size. It lives in `Sources/NotchCore/Crewmate.swift`; `CrewmateTests` check every shape by mood for finite paths, eyes inside the body, the hop playing once and the nudge schedule.

Expanded (340 pt) is a list, one row per active Bot: a 24 pt Crewmate, the Bot's name, the plain step phrase (the approval title for needs-you rows, in butter) and, on the right, the elapsed time for working rows or "Finished · 2m" for done rows, plus Open (needs-you rows show the approval count too). Approve and Deny stay in the chat: the helper protocol has no approval answer, so a needs-you row opens the card. Sections: Needs you, Working (Stop appears on row hover and needs a second click within 3 s), Just finished (retires after 2 minutes),  Voice, Meeting, then the quick chat field (also shown alone when nothing else is). More than 4 rows in a section shows "+N more", which opens the Inbox. Esc closes. The body opens and closes on one spring (response 0.35, damping 0.85) and its rows rise 6 pt and fade in with a 30 ms stagger; instant with Reduce Motion.

## Hover rules

One pure state machine (`Sources/NotchCore/Hover.swift`) driven by global and local mouse-moved monitors; there is no polling timer. Timers exist only while a dwell or a grace period runs, plus a 4 Hz safety tick while the body is open.

- Open: the pointer rests about 90 ms inside the visible pill. A click on the pill opens at once.
- Close: after about 280 ms outside the union of the pill, the body, the corridor between them and an 8 pt margin. Re-entering cancels it.
- Never closes while a text field has focus, a press that began inside is still down, or a Stop confirm is armed.
- Click-through: the window ignores the mouse everywhere outside the hot region. Collapsed, that is only the visible pill (notch plus both ears), so menu-bar items next to it stay clickable. Rects are in the chosen screen's own coordinates.
- Rows keep their order while the body is open; they re-sort only when a row is added or removed.
