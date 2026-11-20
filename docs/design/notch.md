# The notch crew

The notch answers, at a glance, who is working, who needs the owner and who just finished, and lets the owner jump to that chat, stop a run, and see and drive voice. Each active Bot is its little bean rower. It is a desktop plugin (`src/main/notchPlugin.ts`, `src/renderer/src/plugins/notch`) around a Swift helper (`native/notch`). Off by default: Settings > Appearance > "Show Bots in the notch".

![Collapsed](notch/collapsed-crew.png)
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
  meeting { recording, transcribing, startedAt }
  crew    [ <= 6 of { id, name, avatar {color, pattern}, state: needs | error | running | done,
                      phrase <= 60 chars, startedAt, endedAt, workers, approvalId, approvals } ]
```

Helper to main: `ready`, `mute`, `end`, `stop` (meeting), `openQuickChat`, `submit`, `open{id?}` (the approval card, or Inbox), `openBot{id}`, `stopBot{id}`, `openInbox`. There is no approve or deny from the notch.

## Crew states

Derived in main by the pure `deriveCrew` (`src/main/notchCrew.ts`) from the main-process SSE client (`agent`, `entry`, `task` and `activity` channels). Priority is needs > error > running > done, then most recent; at most 6.

- running: a live turn or any running subagent, shell or CLI task. `workers` counts those tasks. `phrase` is the live activity line, else the plain step for the current tool, else "Thinking"; never a raw tool id.
- needs: pending approvals; `phrase` is the approval title.
- done: a run over 20 s ended; shown for 2 minutes or until the chat is opened.
- error: the turn ended with an error entry; same 2 minutes.

The `activity` line costs a summary call on the server, so main asks for it only while the notch is on. `state` pushes are throttled to 5 a second and sent only on change.

## Collapsed and expanded

Left ear: up to three mini rowers overlapping like a crew, "+N" past that. Running rowers do a 1.6 s stroke, staggered; needs faces out with a pulsing orange badge; done cheers once then shows a green tick; error slumps with a red badge. Right ear: one indicator by priority: needs count, voice bars, meeting clock, then worker count and elapsed time of the longest runner. Reduce Motion: static poses, badges kept, no loops. Nothing animates when the crew is static.

Expanded (340 pt): Needs you, Working (Stop appears on row hover and needs a second click within 3 s), Just finished, Voice, Meeting, then the quick chat field (also shown alone when nothing else is). More than 4 rows in a section shows "+N more", which opens the Inbox. Esc closes.

## Hover rules

One pure state machine (`Sources/NotchCore/Hover.swift`) driven by global and local mouse-moved monitors; there is no polling timer. Timers exist only while a dwell or a grace period runs, plus a 4 Hz safety tick while the body is open.

- Open: the pointer rests about 90 ms inside the visible pill. A click on the pill opens at once.
- Close: after about 280 ms outside the union of the pill, the body, the corridor between them and an 8 pt margin. Re-entering cancels it.
- Never closes while a text field has focus, a press that began inside is still down, or a Stop confirm is armed.
- Click-through: the window ignores the mouse everywhere outside the hot region. Collapsed, that is only the visible pill (notch plus both ears), so menu-bar items next to it stay clickable. Rects are in the chosen screen's own coordinates.
- Rows keep their order while the body is open; they re-sort only when a row is added or removed.
