import type { NotchPrefs, NotchRun, NotchState } from '@boathouse/protocol'

/** Notch helper protocol v1. One JSON object per line. Both sides drop anything that fails these checks. */

export const NOTCH_PROTOCOL = 1
const MAX_TEXT = 400
const MAX_LEVELS = 8
const MAX_WINDOWS = 32
const MAX_FLASH_MS = 120_000
const MAX_STATUS = 80

export type { NotchPrefs, NotchRun, NotchState }

/** Persisted pill settings. `on` stops the helper without removing the voice widget. */
export const DEFAULT_NOTCH: NotchPrefs = { on: false, hideFullscreen: true, fallback: false, display: '' }

export interface NotchDisplay { id: string; label: string }

export type ToHelper =
  | { v: 1; op: 'state'; voice: NotchState['voice']; meeting: NotchState['meeting']; run?: NotchRun | null }
  | { v: 1; op: 'settings'; hideFullscreen: boolean; fallback: boolean; display: string }
  | { v: 1; op: 'quit' }
  | { v: 1; op: 'reply'; text: string }
  /** A transient pill line. Empty text clears it. */
  | { v: 1; op: 'flash'; text: string; ms: number }
  /** One short status line next to the pill (dictation). Empty clears it. */
  | { v: 1; op: 'status'; text: string }

export type FromHelper =
  | { v: 1; op: 'ready'; sharing: 'none'; windows: number[] }
  | { v: 1; op: 'mute' }
  | { v: 1; op: 'end' }
  | { v: 1; op: 'stop' }
  | { v: 1; op: 'openQuickChat' }
  | { v: 1; op: 'submit'; text: string }
  | { v: 1; op: 'open'; id?: string }

export type NotchCommand = Exclude<FromHelper, { op: 'ready' }>

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const bool = (v: unknown): v is boolean => typeof v === 'boolean'
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_TEXT && !/[\u0000-\u001f]/.test(v)
const status = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STATUS && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v)
const displayId = (v: unknown): v is string => typeof v === 'string' && /^\d{0,16}$/.test(v)

function levels(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > MAX_LEVELS) return null
  const out: number[] = []
  for (const n of v) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) return null
    out.push(n)
  }
  return out
}

function startedAt(v: unknown): number | null | undefined {
  if (v === null) return null
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e15) return undefined
  return v
}

const TOOL = /^[\w.:-]{1,64}$/
const CARD = /^[\w:-]{1,128}$/
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1e6

/** undefined = invalid. Rebuilt field by field so unknown fields never pass through. */
function runOf(v: unknown): NotchRun | undefined {
  if (!isObj(v)) return undefined
  const { agentName, tool, step, pendingApprovals, approvalId } = v
  const at = startedAt(v.startedAt)
  if (agentName !== null && !text(agentName)) return undefined
  if (tool !== null && !(typeof tool === 'string' && TOOL.test(tool))) return undefined
  if (!count(step) || !count(pendingApprovals) || at === undefined) return undefined
  if (approvalId !== null && !(typeof approvalId === 'string' && CARD.test(approvalId) && pendingApprovals > 0)) return undefined
  return { agentName, tool, step, startedAt: at, pendingApprovals, approvalId }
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
  if (v.op === 'quit') return { v: 1, op: 'quit' }
  if (v.op === 'flash') {
    if (typeof v.ms !== 'number' || !Number.isFinite(v.ms) || v.ms < 0 || !(v.text === '' || text(v.text))) return null
    return { v: 1, op: 'flash', text: v.text as string, ms: Math.min(v.ms, MAX_FLASH_MS) }
  }
  if (v.op === 'reply') return text(v.text) ? { v: 1, op: 'reply', text: v.text } : null
  if (v.op === 'status') return status(v.text) ? { v: 1, op: 'status', text: v.text } : null
  if (v.op === 'settings') {
    if (!bool(v.hideFullscreen) || !bool(v.fallback) || !displayId(v.display)) return null
    return { v: 1, op: 'settings', hideFullscreen: v.hideFullscreen, fallback: v.fallback, display: v.display }
  }
  if (v.op !== 'state' || !isObj(v.voice) || !isObj(v.meeting)) return null
  const level = levels(v.voice.level)
  const at = startedAt(v.meeting.startedAt)
  if (!bool(v.voice.active) || !bool(v.voice.muted) || !level || !bool(v.meeting.recording) || !bool(v.meeting.transcribing) || at === undefined) return null
  const out: ToHelper = { v: 1, op: 'state', voice: { active: v.voice.active, muted: v.voice.muted, level }, meeting: { recording: v.meeting.recording, transcribing: v.meeting.transcribing, startedAt: at } }
  if (v.run === undefined) return out
  if (v.run === null) return { ...out, run: null }
  const run = runOf(v.run)
  return run ? { ...out, run } : null
}

export function decodeFrom(line: string): FromHelper | null {
  const v = parse(line)
  if (!v) return null
  if (v.op === 'open' && v.id !== undefined) return typeof v.id === 'string' && CARD.test(v.id) ? { v: 1, op: 'open', id: v.id } : null
  if (v.op === 'mute' || v.op === 'end' || v.op === 'stop' || v.op === 'openQuickChat' || v.op === 'open') return { v: 1, op: v.op }
  if (v.op === 'submit') return text(v.text) ? { v: 1, op: 'submit', text: v.text } : null
  if (v.op !== 'ready' || v.sharing !== 'none') return null
  const ids = windows(v.windows)
  return ids ? { v: 1, op: 'ready', sharing: 'none', windows: ids } : null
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

export const BAR_COUNT = 5
/** Five bars, each 0..1, so the closed pill stays inside the notch. */
export function bars(level: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 0; i < BAR_COUNT; i++) {
    const n = level[i]
    out.push(typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)
  }
  return out
}

export interface Pill { show: boolean; voice: boolean; meeting: boolean; run: boolean }

/** Idle hides the pill. A call shows the waveform; a meeting shows the recording dot and timer; a run shows the Bot or the approval count. */
export function pillOf(s: NotchState): Pill {
  const voice = s.voice.active
  const meeting = s.meeting.recording || s.meeting.transcribing
  const run = !!s.run
  return { show: voice || meeting || run, voice, meeting, run }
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
