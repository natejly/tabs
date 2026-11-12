import { MATE_SHAPES, type MateShape, type NotchCallPhase, type NotchCrewMember, type NotchCrewMood, type NotchCrewState, type NotchPrefs, type NotchState, type NotchVoice, type NotchVoiceMode } from '@boathouse/protocol'

/** Notch helper protocol v2. One JSON object per line. Both sides drop anything that fails these checks.
 *  A v1 helper (or main) never matches `v: 2`, so a mismatch shows nothing instead of garbage. */

export const NOTCH_PROTOCOL = 2
const MAX_TEXT = 400
const MAX_WINDOWS = 32
const MAX_FLASH_MS = 120_000
const MAX_STATUS = 80
export const MAX_CREW = 6
export const MAX_PARTIAL = 80
export const MAX_PHRASE = 60

export type { NotchCrewMember, NotchCrewMood, NotchCrewState, NotchPrefs, NotchState, NotchVoice, NotchVoiceMode }

/** Persisted pill settings. `on` stops the helper without removing the voice widget. */
export const DEFAULT_NOTCH: NotchPrefs = { on: false, hideFullscreen: true, fallback: false, display: '' }

export interface NotchDisplay { id: string; label: string }

export type ToHelper =
  | { v: 2; op: 'state'; voice: NotchVoice; meeting: NotchState['meeting']; crew: NotchCrewMember[] }
  | { v: 2; op: 'settings'; hideFullscreen: boolean; fallback: boolean; display: string }
  | { v: 2; op: 'quit' }
  | { v: 2; op: 'reply'; text: string }
  /** A transient pill line. Empty text clears it. */
  | { v: 2; op: 'flash'; text: string; ms: number }
  /** One short status line next to the pill (dictation). Empty clears it. */
  | { v: 2; op: 'status'; text: string }

export type FromHelper =
  | { v: 2; op: 'ready'; sharing: 'none'; windows: number[] }
  | { v: 2; op: 'mute' }
  | { v: 2; op: 'end' }
  | { v: 2; op: 'stop' }
  | { v: 2; op: 'openQuickChat' }
  | { v: 2; op: 'submit'; text: string }
  /** Opens the approval card `id`, or the chat of the first pending one when absent. Never approves. */
  | { v: 2; op: 'open'; id?: string }
  /** Focus the app on this Bot's chat. */
  | { v: 2; op: 'openBot'; id: string }
  /** Stop this Bot's live turn. */
  | { v: 2; op: 'stopBot'; id: string }
  | { v: 2; op: 'openInbox' }

export type NotchCommand = Exclude<FromHelper, { op: 'ready' }>

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const bool = (v: unknown): v is boolean => typeof v === 'boolean'
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_TEXT && !/[\u0000-\u001f]/.test(v)
const status = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STATUS && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v)
const displayId = (v: unknown): v is string => typeof v === 'string' && /^\d{0,16}$/.test(v)

function startedAt(v: unknown): number | null | undefined {
  if (v === null) return null
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e15) return undefined
  return v
}

const CARD = /^[\w:-]{1,128}$/
const BOT = /^[\w:.-]{1,128}$/
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1e6
const line = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v)
const MODES: readonly NotchVoiceMode[] = ['off', 'listening', 'speaking', 'call', 'dictating', 'wake-armed']
const PHASES: readonly NotchCallPhase[] = ['listening', 'thinking', 'speaking', 'ended']
const STATES: readonly NotchCrewState[] = ['needs', 'error', 'running', 'done']
const MOODS: readonly NotchCrewMood[] = ['idle', 'working', 'waiting', 'error', 'done']

/** undefined = invalid. Rebuilt field by field so unknown fields never pass through. */
function voiceOf(v: unknown): NotchVoice | undefined {
  if (!isObj(v) || !MODES.includes(v.mode as NotchVoiceMode)) return undefined
  const out: NotchVoice = { mode: v.mode as NotchVoiceMode }
  if (v.muted !== undefined) { if (!bool(v.muted)) return undefined; out.muted = v.muted }
  if (v.level !== undefined) { if (typeof v.level !== 'number' || !Number.isFinite(v.level) || v.level < 0 || v.level > 1) return undefined; out.level = v.level }
  if (v.partial !== undefined) { if (!line(v.partial, MAX_PARTIAL)) return undefined; out.partial = v.partial }
  if (v.caption !== undefined) { if (!line(v.caption, MAX_PARTIAL)) return undefined; out.caption = v.caption }
  if (v.name !== undefined) { if (!line(v.name, MAX_PHRASE)) return undefined; out.name = v.name }
  if (v.color !== undefined) { if (typeof v.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v.color)) return undefined; out.color = v.color }
  if (v.shape !== undefined) { if (!MATE_SHAPES.includes(v.shape as MateShape)) return undefined; out.shape = v.shape as MateShape }
  if (v.phase !== undefined) { if (!PHASES.includes(v.phase as NotchCallPhase)) return undefined; out.phase = v.phase as NotchCallPhase }
  if (v.startedAt !== undefined) { const at = startedAt(v.startedAt); if (typeof at !== 'number') return undefined; out.startedAt = at }
  return out
}

function memberOf(v: unknown): NotchCrewMember | undefined {
  if (!isObj(v)) return undefined
  const { id, name, state, phrase, workers, approvalId, approvals } = v
  const at = startedAt(v.startedAt)
  const end = startedAt(v.endedAt)
  const { shape, color, mood } = v
  if (typeof id !== 'string' || !BOT.test(id) || !line(name, MAX_PHRASE) || !STATES.includes(state as NotchCrewState) || !line(phrase, MAX_PHRASE + 20)) return undefined
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color) || !MATE_SHAPES.includes(shape as MateShape) || !MOODS.includes(mood as NotchCrewMood)) return undefined
  if (at === undefined || end === undefined || !count(workers) || !count(approvals)) return undefined
  if (approvalId !== null && !(typeof approvalId === 'string' && CARD.test(approvalId) && approvals > 0)) return undefined
  if (state === 'needs' && approvals === 0) return undefined
  return { id, name, shape: shape as MateShape, color, mood: mood as NotchCrewMood, state: state as NotchCrewState, phrase, startedAt: at, endedAt: end, workers, approvalId, approvals }
}

function crewOf(v: unknown): NotchCrewMember[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_CREW) return undefined
  const out: NotchCrewMember[] = []
  for (const m of v) {
    const r = memberOf(m)
    if (!r || out.some((x) => x.id === r.id)) return undefined
    out.push(r)
  }
  return out
}

function windows(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > MAX_WINDOWS) return null
  const out: number[] = []
  for (const n of v) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return null
    if (!out.includes(n)) out.push(n)
  }
  return out
}

function parse(line: string): Record<string, unknown> | null {
  const s = line.trim()
  if (!s || s.length > 16_384) return null
  try {
    const v = JSON.parse(s) as unknown
    if (!isObj(v) || v.v !== NOTCH_PROTOCOL || typeof v.op !== 'string') return null
    return v
  } catch { return null }
}

export function decodeTo(line: string): ToHelper | null {
  const v = parse(line)
  if (!v) return null
  if (v.op === 'quit') return { v: 2, op: 'quit' }
  if (v.op === 'flash') {
    if (typeof v.ms !== 'number' || !Number.isFinite(v.ms) || v.ms < 0 || !(v.text === '' || text(v.text))) return null
    return { v: 2, op: 'flash', text: v.text as string, ms: Math.min(v.ms, MAX_FLASH_MS) }
  }
  if (v.op === 'reply') return text(v.text) ? { v: 2, op: 'reply', text: v.text } : null
  if (v.op === 'status') return status(v.text) ? { v: 2, op: 'status', text: v.text } : null
  if (v.op === 'settings') {
    if (!bool(v.hideFullscreen) || !bool(v.fallback) || !displayId(v.display)) return null
    return { v: 2, op: 'settings', hideFullscreen: v.hideFullscreen, fallback: v.fallback, display: v.display }
  }
  if (v.op !== 'state' || !isObj(v.meeting)) return null
  const voice = voiceOf(v.voice)
  const crew = crewOf(v.crew)
  const at = startedAt(v.meeting.startedAt)
  if (!voice || !crew || !bool(v.meeting.recording) || !bool(v.meeting.transcribing) || at === undefined) return null
  return { v: 2, op: 'state', voice, meeting: { recording: v.meeting.recording, transcribing: v.meeting.transcribing, startedAt: at }, crew }
}

export function decodeFrom(line: string): FromHelper | null {
  const v = parse(line)
  if (!v) return null
  if (v.op === 'open' && v.id !== undefined) return typeof v.id === 'string' && CARD.test(v.id) ? { v: 2, op: 'open', id: v.id } : null
  if (v.op === 'openBot' || v.op === 'stopBot') return typeof v.id === 'string' && BOT.test(v.id) ? { v: 2, op: v.op, id: v.id } : null
  if (v.op === 'mute' || v.op === 'end' || v.op === 'stop' || v.op === 'openQuickChat' || v.op === 'open' || v.op === 'openInbox') return { v: 2, op: v.op }
  if (v.op === 'submit') return text(v.text) ? { v: 2, op: 'submit', text: v.text } : null
  if (v.op !== 'ready' || v.sharing !== 'none') return null
  const ids = windows(v.windows)
  return ids ? { v: 2, op: 'ready', sharing: 'none', windows: ids } : null
}

export function encodeTo(m: ToHelper): string | null {
  const line = JSON.stringify(m)
  return decodeTo(line) ? line : null
}

export function encodeFrom(m: FromHelper): string | null {
  const line = JSON.stringify(m)
  return decodeFrom(line) ? line : null
}

export function notchPrefs(raw: unknown): NotchPrefs {
  const o = isObj(raw) ? raw : {}
  return {
    on: bool(o.on) ? o.on : DEFAULT_NOTCH.on,
    hideFullscreen: bool(o.hideFullscreen) ? o.hideFullscreen : DEFAULT_NOTCH.hideFullscreen,
    fallback: o.fallback === true,
    display: displayId(o.display) ? o.display : '',
  }
}

/** One line for the notch reply. The voice thread itself stays closed until the owner opens it. */
export function oneLine(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > 160 ? t.slice(0, 160) : t
}

/** One line, whitespace collapsed, cut to the wire's 80 characters with an ellipsis. */
export const clip80 = (t: string): string => { const x = t.replace(/\s+/g, ' ').trim(); return x.length > MAX_PARTIAL ? `${x.slice(0, MAX_PARTIAL - 1)}…` : x }

/** The talking Bot on the wire: name, Crewmate and when the call began. */
export interface CallBot { name: string; shape: MateShape; color: string; startedAt: number }

/** The voice section's mode from the signals the app already has. Pure so it can be tested. `bot` adds the call fields (phase, Bot, caption); without it the output is the plain v2 voice. */
export function voiceFrom(active: boolean, muted: boolean, rawLevel: number, panel: { phase: string; caption?: string; lines: readonly { who: string; text: string }[] }, held: boolean, wakeArmed: boolean, bot?: CallBot): NotchVoice {
  const level = Math.round(Math.min(1, Math.max(0, rawLevel || 0)) * 10) / 10 // coarse steps: fewer pushes
  if (active) {
    const heard = [...panel.lines].reverse().find((l) => l.who === 'user')?.text.replace(/\s+/g, ' ').trim() ?? ''
    const partial = panel.phase === 'speaking' || !heard ? undefined : clip80(heard)
    const out: NotchVoice = { mode: panel.phase === 'speaking' ? 'speaking' : 'call', muted, level, ...(partial ? { partial } : {}) }
    if (!bot) return out
    const said = panel.phase === 'speaking' && panel.caption ? clip80(panel.caption) : ''
    return { ...out, phase: panel.phase as NotchCallPhase, name: bot.name.slice(0, MAX_PHRASE) || 'Bot', shape: bot.shape, color: bot.color, startedAt: bot.startedAt, ...(said ? { caption: said } : {}) }
  }
  if (held) return { mode: 'listening', level }
  return { mode: wakeArmed ? 'wake-armed' : 'off' }
}

/** The call a moment after hang-up: same Bot, ended, no level or words. The notch shows "Call ended" then shrinks. */
export const endedVoice = (v: NotchVoice): NotchVoice => ({ ...v, mode: 'call', phase: 'ended', muted: false, level: 0, partial: undefined, caption: undefined })

export interface Pill { show: boolean; voice: boolean; meeting: boolean; crew: boolean }

/** Idle hides the pill. wake-armed alone is ambient and never shows it. */
export function pillOf(s: NotchState, crew: readonly NotchCrewMember[]): Pill {
  const voice = s.voice.mode !== 'off' && s.voice.mode !== 'wake-armed'
  const meeting = s.meeting.recording || s.meeting.transcribing
  const has = crew.length > 0
  return { show: voice || meeting || has, voice, meeting, crew: has }
}

export interface DisplayIn { id: number; internal?: boolean; bounds: { width: number; height: number } }

/** Labels for the display select. Duplicate names gain the resolution so the value is never free text. */
export function displayChoices(list: readonly DisplayIn[]): NotchDisplay[] {
  const rows = list.filter((d) => Number.isSafeInteger(d.id) && d.id > 0)
  let ext = 0
  const base = rows.map((d) => (d.internal ? 'Built-in' : `Display ${++ext}`))
  const n = new Map<string, number>()
  for (const l of base) n.set(l, (n.get(l) ?? 0) + 1)
  return rows.map((d, i) => {
    const label = (n.get(base[i]!) ?? 0) > 1 ? `${base[i]} ${d.bounds.width}×${d.bounds.height}` : base[i]!
    return { id: String(d.id), label }
  })
}
