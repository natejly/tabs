# Animated avatar

The Bot's own character (the Pebble, drawn in 3D by `Ava`) shows up in the left sidebar and, while the Bot works, in its chat. It reacts to the pointer (see Interaction) but makes no API calls and no network requests. The desktop plugin lives in `packages/desktop/src/renderer/src/plugins/avatar/`.

## Sidebar

Every Bot row (wide) and tile (collapsed), the main Bot included, wears an `Ava` through the `rail-avatar` panel slot (`RailAva`); with the plugin or the setting off, the sidebar falls back to the flat avatar. Crew rows keep their folder of flat member avatars. Mood comes from `chatMood(status, failed)` in `mood.ts`:

| Mood | When | Look |
| --- | --- | --- |
| working | status `thinking` or `working` | the only animated state: a small row and head turn |
| approval | status `waiting` (the row also shows the "Needs you" dot) | still |
| error | idle and the chat's newest outcome entry is an `error` | still, with a red `!` mark so it never reads by colour alone |
| idle | otherwise | still 3D pose |

Busy beats error. The outcome is the newest entry that is not noise (`OUTCOME_NOISE` in the protocol: notices, event lines, thinking, digests, plans, routine events, documents, artifacts). The server seeds it (`GET /api/agents/failed`, `Transcript.lastFailed`) so it survives a reload; live `entry` events update it (`failedAfter`). It is keyed by session id, so starting a new chat clears it. The row tooltip and the collapsed tile's `aria-description` say "Needs you", "Hit an error" or "Working".

Moods that need a lively face (listening, speaking, celebrating, surprised, sad, sleeping) no longer drive anything; they remain in the `#rowers` dev gallery.

## In the chat

While a Bot works, core draws its character at the foot of the transcript (`components/Presence.tsx`, or `StreamDots` while the reply streams in), not this plugin. Work still running after the turn is the "Waiting on ..." row above the message box (`plugins/workers`), which has no character. The `chat-status` slot that held a small copy beside the old status line is retired.

## Interaction

`useAvatarOrbit` (`lib/avatarMotion.ts`) turns the head on an `.ava-orbit` layer between `.ava-persp` and `.ava-body`; the pure math is in `lib/avatarAnim.ts`.

- Look-at: hovering tilts the face a few degrees toward the pointer.
- Drag orbit: press and drag to turn it (0.6 deg per px, clamped to 55 yaw / 35 pitch; the passive wobble is paused while dragging). A drag past 4 px does not click through to the row.
- Release: a damped spring returns it (inherits the drag velocity, so a flick overshoots a little).
- Nod: a click without a drag (mouse or touch, not keyboard activation) dips the face and still selects the row. Ctrl-click (the Mac context menu) and right-click are ignored.
- Collapsed sidebar tiles are draggable for reordering, so there the avatar only looks and nods; the native drag keeps working. Wide rows and the main tile orbit.
- Reduced motion: the avatar ignores the pointer entirely, and turning it on mid-hover or mid-drag drops the avatar to rest.
- No rAF while idle: the loop starts on input and stops once settled (`data-live` marks a running one).

## CPU rules

- Only a working chat animates. Every other sidebar avatar is a still pose, so an idle sidebar costs nothing per frame.
- Animations are `transform`/`opacity` on HTML layers (`.ava-persp`, `.ava-body`) only; the CSS forces `animation: none` on everything inside the SVG, so nothing repaints. No per-frame JS while idle: the pointer orbit runs one rAF loop per avatar only while its spring is unsettled.
- Marks and the approval ring are hidden at 38 px, except the error mark.
- `html.blurred` and offscreen (`.ava[data-off]`) pause animation; the system reduced-motion setting stops it entirely and the still pose remains.

## Always on

There is no toggle: the avatars are always on, and a stale `boathouse.avatarPresence` value in `localStorage` is ignored. Reduced motion still shows the still pose.

Dev gallery: open the app at `#rowers` to see every mood (`data-mood` on each) without a live run.

## iOS

`MoodAvatar` sits in the chat header. It is off by default, behind Settings > Appearance > Animated avatar, and the mapping lives in BoathouseKit `AvatarMood.swift`.

Known gaps: there is no listening signal at the header, so listening never fires; speaking from `SpeakingNow` only updates on re-render; the main Bot shows its mark with no mood face; not yet tested on a device.
