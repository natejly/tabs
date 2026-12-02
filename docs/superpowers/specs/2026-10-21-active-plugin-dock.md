# Active plugin dock

Date: 2026-10-21. Branch: `active-plugin-dock` (off `build`, with `meetings-plugin` merged in).

## What

A small floating stack of icons on the right edge of the desktop window, one per plugin session that is live right now: a meeting being recorded, a talk-mode or realtime voice call, a running Claude Code session, and whatever comes next. Clicking an icon opens a non-modal popover beside it with the session's status (live label and timer), its quick controls (Stop, End, Mute, Open, Steer...), and that plugin's own settings. Nothing is shown when nothing is live. The dock adds no permanent nav or rail items.

The meetings recording banner in the main pane and the top-centre talk pill both fold into the dock, so a live session is always reached the same way.

## Why a generic registry

Core stays generic (CLAUDE.md: anything that isn't the core chat is a plugin). The dock is a renderer registry like `appViews` and the settings pages: plugins push sessions into it, the shell renders whatever is there, and the dock knows nothing about meetings, voice or Claude Code.

## API (`packages/desktop/src/renderer/src/lib/dock.ts`, pure, no React)

```ts
import type { ComponentType } from 'react'
import type { IconName } from '../components/icons'

export interface DockControl { id: string; label: string; icon?: IconName; danger?: boolean; /** Toggle state for aria-pressed (Mute). */ pressed?: boolean; run(): void }
export interface DockSession {
  /** Stable per session, e.g. 'meetings:<meetingId>', 'talk', 'claude-code:<sessionId>'. */
  id: string
  /** Plugin id, for grouping and tests ('meetings' | 'voice' | 'claude-code' | ...). */
  plugin: string
  icon: IconName
  /** Short name: "Weekly sync", "Talking with Nova", "claude in ~/src/app". */
  label: string
  /** Live one-liner. A function gets the current time so timers need no per-second updates from the plugin. */
  status: string | ((now: number) => string)
  /** Dot colour on the icon: 'rec' (red, recording), 'live' (working green), 'busy' (warn). */
  tone?: 'rec' | 'live' | 'busy'
  controls: DockControl[]
  /** Extra live detail rendered under the status (mic level, latency HUD). */
  Detail?: ComponentType
  /** That plugin's settings, rendered in a collapsible "Settings" section. */
  Settings?: ComponentType
}

export function registerSession(s: DockSession): void       // add or replace by id
export function updateSession(id: string, patch: Partial<Omit<DockSession, 'id'>>): void // no-op if absent
export function clearSession(id: string): void
export function getSessions(): readonly DockSession[]      // insertion order, stable snapshot for useSyncExternalStore
export function subscribe(cb: () => void): () => void
```

`useDock()` (in `components/Dock.tsx`) is `useSyncExternalStore(subscribe, getSessions)`.

Rules: a plugin registers when its session starts, updates when something changes (label, status, controls, tone), and clears when it ends. Registration is idempotent by id. The store never calls into React; only the Dock component renders.

## Dock component (`components/Dock.tsx`, mounted once in `App.tsx`'s Shell)

- Returns null with no sessions. Otherwise a `<nav class="dock" aria-label="Live sessions">` fixed to the right edge, vertically centred, stacked column, one round `button` per session, newest at the bottom.
- Each button: the plugin icon, a pulsing status dot (`dock-dot`, colour by `tone`), `aria-label="<label>: <status>"`, `aria-haspopup="dialog"`, `aria-expanded`, wrapped in the shared `Tip` (side `right` is wrong at the right edge, so use `top`). Keyboard: Tab reaches the buttons, Enter/Space opens.
- One popover open at a time: `<div class="dock-pop" role="dialog" aria-label="<label>">` anchored beside the button (fixed, right of the dock, top clamped on screen like `ContextMenu`). Contents, top to bottom:
  1. Header: icon, label, status line (`role="status" aria-live="off"`, re-rendered by `useNow(1000)` while open), close button (`aria-label="Close"`).
  2. `Detail` if given.
  3. Controls row: one `btn sm` per control (`danger` class when danger, `aria-pressed` when `pressed` is defined).
  4. `Settings` if given, inside a `<details>` summary "Settings" (native disclosure: keyboard and aria for free), scrollable, max height so it never leaves the window.
- Focus moves to the close button on open and returns to the icon on close. Escape closes. Clicking outside or focus leaving the popover closes it (same pattern as `ContextMenu`). Not a focus trap: it is non-modal.
- Reduced motion: no pulse.
- Styles follow `talk-pill` / `ctx-menu` tokens (`--surface-2`, `--border-strong`, `--shadow-2`, `--radius-lg`). z-index 45 for the dock and 46 for its popover: above the side panels, below modals (50) and toasts (60).

## Plugins wired now

### Meetings (`components/meetings/MeetingHost.tsx`)

An effect on the recorder state registers `meetings:<meeting.id>` while `phase` is `recording` or `processing`, and clears it otherwise (and on unmount).

- icon `mic`, tone `rec` while recording, `busy` while processing
- label: meeting title
- status: `(now) => pillLabel(now - localStart, hasThem)` while recording; `writingLabel(meeting.pending)` while processing
- controls: Open (opens the meeting beside the chat via `openBeside`), Stop (`recorder.stop()`, danger) while recording
- Settings: `MeetingsSettings`

The recording `Banner` with `LiveStatus` leaves `MeetingHost`. `LiveStatus` stays for the Apps card. The calendar suggestion banner stays (not a live session).

### Talk mode and realtime voice (`components/TalkProvider.tsx`)

An effect on `call` registers `talk` while a call is open and clears it when it ends.

- icon `speaker` (meetings keep `mic`, so two live icons differ), tone `live`
- label: `Talking with <Bot name>`
- status: `(now) => formatElapsed(now - startedAt)` plus `· muted` when muted
- controls: Mute/Unmute (`pressed`), End (danger)
- Detail: the live mic level bar and, in Tweaker mode, the latency HUD (moved from `TalkPill`)
- Settings: `VoiceSection` from `pages/SettingsVoice.tsx`

`TalkPill.tsx` is deleted; its rAF level loop moves into the Detail component. Mute is new and small: `openCall` exposes `mute(on)` which toggles `enabled` on the mic stream's audio tracks; `TalkCtx` gains `muted` and `mute(on)`. The `mock-voice` screenshot hook keeps working (it only sets `call`).

### Claude Code (branch `claude-code-plugin`, not built yet)

No code here beyond the API. When that plugin lands it registers one session per running Claude Code session from its host component:

```ts
registerSession({
  id: `claude-code:${sessionId}`, plugin: 'claude-code', icon: 'terminal', tone: 'live',
  label: `Claude Code · ${shortCwd}`, status: (now) => `${phaseLabel} · ${formatElapsed(now - startedAt)}`,
  controls: [{ id: 'steer', label: 'Steer', run: openSteerComposer }, { id: 'stop', label: 'Stop', danger: true, run: stop }],
  Settings: ClaudeCodeSettings,
})
```

and `updateSession` on each phase change, `clearSession` on exit.

## Out of scope

Drag to reorder, badges with counts, a server-side session registry (sessions here are renderer state; the Claude Code plugin may mirror server events into the dock from its own SSE channel), remembering which popover was open.

## Testing

- `pnpm --filter @boathouse/desktop typecheck`
- `src/test/dock.test.ts`: register/replace/update/clear/order/subscribe on the pure store
- existing `talk.test.ts`, `meetingsCapture.test.ts`, `commands.test.ts`, one at a time
