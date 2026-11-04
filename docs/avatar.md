# Presence avatar

A small animated copy of the Bot's own character sits at the top right of its chat. It is display only: no clicks, no API calls, no network. The desktop plugin lives in `packages/desktop/src/renderer/src/plugins/avatar/`; `mood.ts` is the pure state mapping.

## Moods

First match wins. Windows are measured from the entry's time (or from when the Bot was seen going busy to idle).

| Mood | Trigger | Window |
| --- | --- | --- |
| approval | a pending approval, or the Bot is `waiting` | while pending; always first |
| surprised | newest entry is an owner message sent into a running turn (`steering`); timed from when the flag is first seen live, since the server sets it after triage | 2.5 s |
| speaking | a voice call with this Bot is speaking, or its reply is streaming | while it lasts |
| listening | a voice call with this Bot is listening | while it lasts |
| working | status `working` | while it lasts |
| thinking | status `thinking`, or the voice call is thinking | while it lasts |
| error | newest significant entry is an `error` | 5 min |
| sad | the current turn (after the last owner message) has a denied or expired approval, a failed or cancelled task, or a cancelled or denied tool call, even if the Bot replied after it; an `error` entry wins. A tool that merely errored is not sad | 60 s after the newest one (a denied tool call counts from the decision time, not when the approval card appeared) |
| celebrating | the Bot just finished, the turn ran a tool successfully or finished a task, had no denial or failure and no errored tool, and the newest entry is a completed reply (stamped with `turn`) or a finished task. A notice last (round limit, no reply) or a reply the owner cut short never celebrates; a halt (`loop_detected`, `denials_stop`) is an `error` entry and reads as error | 6 s |
| sleeping | nothing in the transcript for 10 min (an empty transcript stays idle) | after 10 min |
| idle | otherwise | |

Notices, event lines and thinking never decide a mood. One timer wakes the avatar when a window ends; there is no polling. Crew chats have no Bot, so nothing shows. The avatar is hidden in split tiles and in panes narrower than 1000 px.

Face parallax (the face drifting against the body) runs only in the short, lively moods: it repaints the whole SVG each frame, which measured about 2% of a core on an idle chat. Idle and sleeping use only the compositor head turn (measured about +0.5% of a core in total, within noise); the sleeping z's are still. 

Every mood has a face and a mark that read without motion (and not by colour alone). With the system reduced-motion setting on, all animation stops and the still pose remains. Photo avatars draw no face; the marks, shading and status ring still apply.

## Status row mini

While a Bot works, a ~24 px copy of the same character sits left of the status text (the `chat-status` panel slot, rendered by the chat's status and typing rows; crew rows keep their sender avatar). It shows `working` or `thinking`, is `aria-hidden` (the status line is the live region), and the same preference turns it off. Everything that moves is an HTML layer on the compositor (a small bob and a counter-scaling contact shadow, plus the head turn); the SVG marks are hidden and no SVG element animates, so nothing repaints per frame. Reduced motion stops it like the big one.

## Turning it off

Settings > Appearance > Animated avatar. It is stored per device in `localStorage` (`boathouse.avatarPresence`), defaults on, and takes effect immediately. Off mounts nothing.

Dev gallery: open the app at `#rowers` to see every mood (`data-mood` on each) without a live run.

## iOS

`MoodAvatar` sits in the chat header. It is off by default, behind Settings > Appearance > Animated avatar, and the mapping lives in BoathouseKit `AvatarMood.swift`.

Known gaps: there is no listening signal at the header, so listening never fires; speaking from `SpeakingNow` only updates on re-render; the main Bot shows its mark with no mood face; not yet tested on a device.
