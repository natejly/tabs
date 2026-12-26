import type { DisplayResponse } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'

/** The Screen card's logic, kept free of React and noVNC so it can be tested. */

export const SCREEN = { width: 1280, height: 800 }
export const CONTROL_IDLE_MS = 10 * 60_000
export const MAX_RETRIES = 5

// ---- owner control: explicit takeover, explicit handback ----
export interface ControlState { on: boolean; confirmed: boolean }
export type ControlEvent = 'ask' | 'confirm' | 'cancel' | 'off' | 'unmount' | 'switch' | 'idle'
export type ControlEffect = 'confirm-dialog' | 'post-on' | 'post-off'
export const INITIAL_CONTROL: ControlState = { on: false, confirmed: false }

/** View-only is the default; control turns on only after the owner confirmed (once per app session) and always ends on off, unmount, Bot switch or 10 idle minutes. */
export function stepControl(s: ControlState, e: ControlEvent): { state: ControlState; effect?: ControlEffect } {
  switch (e) {
    case 'ask': return s.on ? { state: s } : s.confirmed ? { state: { ...s, on: true }, effect: 'post-on' } : { state: s, effect: 'confirm-dialog' }
    case 'confirm': return s.on ? { state: s } : { state: { on: true, confirmed: true }, effect: 'post-on' }
    case 'cancel': return { state: s }
    default: return s.on ? { state: { ...s, on: false }, effect: 'post-off' } : { state: s }
  }
}
/** The banner above the screen saying who has it; hidden (empty text) unless the screen is live. */
export function controlBar(s: ControlState, live: boolean, botName: string): { text: string; tone: 'control' | 'watch' | '' } {
  if (!live) return { text: '', tone: '' }
  return s.on ? { text: `You're in control. ${botName} is paused.`, tone: 'control' } : { text: `${botName} is in control. You're watching.`, tone: 'watch' }
}
/** What Esc closes: fullscreen first, then the pop-out. Null leaves the key alone. */
export const escapeTarget = (key: string, full: boolean, pop: boolean): 'full' | 'pop' | null => (key !== 'Escape' ? null : full ? 'full' : pop ? 'pop' : null)
export const viewOnly = (s: ControlState): boolean => !s.on

// ---- one shared view: thumbnail, panel and fullscreen ----
export type ViewSize = 'thumb' | 'panel' | 'full'
/** 0 when the only view is a thumbnail or the window is in the background; 6 when someone is looking at the panel or fullscreen. */
export function paceQuality(sizes: ViewSize[], hidden: boolean): 0 | 6 {
  if (hidden || !sizes.some((s) => s !== 'thumb')) return 0
  return 6
}
/** The live canvas sits in the largest view. The others get a slow snapshot of it. */
export function winningView(sizes: ViewSize[]): ViewSize | undefined {
  const rank: Record<ViewSize, number> = { full: 3, panel: 2, thumb: 1 }
  return [...sizes].sort((a, b) => rank[b] - rank[a])[0]
}

const takeover = new Set<string>()
/** The handoff card asked this Bot's screen to be taken. The Screen card consumes it when it mounts. */
export function requestTakeover(id: string): void { if (id) takeover.add(id) }
const granted = new Set<string>()
/** The owner clicked Open screen / Take over on a handoff card: show this Bot's Screen view even without a computer yet (a handoff can start one). */
export function grantScreen(id: string): void { if (id) granted.add(id) }
/** The Screen card shows (watch, take over) whenever the Bot has a computer, in any mode; a handoff click or Dev mode shows it regardless. */
export const screenShown = (devMode: boolean, id: string, hasComputer = false): boolean => devMode || hasComputer || granted.has(id)
export function consumeTakeover(id: string): boolean { return takeover.delete(id) }

/** True while a `computer` action is in flight in the recent transcript: that's when the inline thumbnail shows. */
export function botUsingScreen(entries: { body: { kind: string; name?: string; status?: string } }[]): boolean {
  const from = Math.max(0, entries.length - 40)
  for (let i = entries.length - 1; i >= from; i--) {
    const b = entries[i]!.body
    if (b.kind === 'user_message') return false
    if (b.kind === 'tool_call' && b.name === 'computer' && b.status === 'running') return true
  }
  return false
}

// ---- connection ----
export type Conn = 'idle' | 'connecting' | 'live' | 'retrying' | 'failed'
/** Delay before reconnect attempt n (0-based): 1 s doubling to 8 s; null after MAX_RETRIES. */
export const retryDelay = (attempt: number): number | null => (attempt >= MAX_RETRIES ? null : Math.min(8000, 1000 * 2 ** attempt))

/** `ws(s)://host/api/agents/:id/display/ws`. The token is never in the URL: it travels as the `bearer.<token>` subprotocol. */
export function wsUrl(serverUrl: string, path: string): string {
  const u = new URL(serverUrl)
  return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}${path}`
}
export const displayWsUrl = (serverUrl: string, agentId: string): string => wsUrl(serverUrl, `/api/agents/${encodeURIComponent(agentId)}/display/ws`)
export const bearerProtocol = (token: string): string => `bearer.${token}`

// ---- what to show ----
export interface ScreenView { /** Missing when the frame's own words say it all. */ badge?: { text: string; tone: 'ok' | 'warn' | '' }; placeholder?: string; canWake: boolean; live: boolean }
export function screenView(d: DisplayResponse | null, conn: Conn, botName = 'The Bot'): ScreenView {
  if (!d) return { badge: { text: 'Starting', tone: '' }, placeholder: 'Checking the screen…', canWake: false, live: false }
  if (d.display === 'unavailable') return { placeholder: d.state === 'unavailable' && d.imageHint ? d.imageHint : t('The screen is not set up yet. {name} can still use the computer without it.', { name: botName }), canWake: false, live: false }
  if (conn === 'live') return { badge: { text: 'Live', tone: 'ok' }, canWake: false, live: true }
  if (conn === 'connecting') return { badge: { text: 'Starting', tone: '' }, placeholder: 'Connecting…', canWake: false, live: false }
  if (conn === 'retrying') return { badge: { text: 'Starting', tone: 'warn' }, placeholder: 'Reconnecting…', canWake: false, live: false }
  if (conn === 'failed') return { badge: { text: 'Disconnected', tone: 'warn' }, placeholder: 'Disconnected. Retry', canWake: true, live: false }
  return d.display === 'asleep' ? { badge: { text: 'Off', tone: '' }, placeholder: 'Start computer', canWake: true, live: false } : { badge: { text: 'Starting', tone: '' }, placeholder: 'Connecting…', canWake: false, live: false }
}

/** Reset deletes the computer and its saved site logins. The Files folder on this Mac stays. */
export const RESET_CONFIRM = "Reset this Bot's computer? Installed programs and saved site logins will be erased. Files in the Files list stay."
export const BOX_STOP_FAIL = "Couldn't stop this Bot's computer. Try again."
export const BOX_START_FAIL = "Couldn't start this Bot's computer. Try again."
export const BOX_RESET_FAIL = "Couldn't reset this Bot's computer. Try again."

// ---- approval card marker ----
/** The last "(x, y)" in an action's detail line ("Click (640, 412)", "Drag (1, 2) to (3, 4)"). */
export function coordFromDetail(detail: string): [number, number] | undefined {
  const all = [...detail.matchAll(/\((\d+),\s*(\d+)\)/g)]
  const m = all.at(-1)
  return m ? [Number(m[1]), Number(m[2])] : undefined
}
/** Marker position as percentages of the displayed screenshot, so it needs no pixel measuring. */
export function markerPercent([x, y]: [number, number]): { left: string; top: string } {
  const pc = (v: number, max: number) => `${Math.min(100, Math.max(0, (v / max) * 100)).toFixed(2)}%`
  return { left: pc(x, SCREEN.width), top: pc(y, SCREEN.height) }
}
