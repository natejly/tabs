// Dictate anywhere, pure part (no electron): text cleaning, strict helper-line parsers and the capture state machine.
// Transcript text only ever lives in `parts` here and in the pipes to the helpers: never in a status, a log or an IPC reply.
import { DEFAULT_DICTATION, type DictationPrefs } from '@boathouse/protocol'
import { normalizeAccelerator, validateAccelerator } from './shortcuts'

export const MAX_CAPTURE_MS = 120_000
export const FINISH_MS = 8_000
export const STATUS_MS = 2_500
const MAX_CHARS = 20_000

/** Every control character and newline becomes one space; the helper strips again. A newline could submit a form or run a shell line. */
export function cleanDictation(text: string): string {
  return text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/ {2,}/g, ' ').trim().slice(0, MAX_CHARS).trimEnd()
}

// ---- settings ----
export function dictationPrefs(raw: unknown): DictationPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const s = typeof o.shortcut === 'string' && validateAccelerator(o.shortcut).ok ? o.shortcut.trim() : DEFAULT_DICTATION.shortcut
  return { on: o.on === true, shortcut: s }
}

export function validateDictationPatch(p: unknown): { patch: Partial<DictationPrefs> } | { error: string } {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'Invalid settings' }
  const out: Partial<DictationPrefs> = {}
  for (const [k, val] of Object.entries(p)) {
    if (val === undefined) continue
    if (k === 'on') { if (typeof val !== 'boolean') return { error: 'Invalid value for on' }; out.on = val }
    else if (k === 'shortcut') {
      if (typeof val !== 'string') return { error: 'Invalid shortcut' }
      const r = validateAccelerator(val)
      if (!r.ok) return { error: r.error }
      out.shortcut = val.trim()
    } else return { error: `Unknown setting ${k}` }
  }
  return { patch: out }
}

/** True when `accel` is the same key combination as any of `others`. */
export function shortcutClash(accel: string, others: readonly string[]): boolean {
  const a = normalizeAccelerator(accel)
  if (!a) return false
  return others.some((o) => { const b = normalizeAccelerator(o); return !!b && b.key === a.key && b.mods.join() === a.mods.join() })
}

// ---- helper lines ----
export type MicEvent =
  | { t: 'ready' } | { t: 'listening' } | { t: 'done' }
  | { t: 'final'; text: string }
  | { t: 'error'; message: 'mic' | 'ondevice' | 'speech' | 'limit' }
export type ActReply =
  | { ok: true }
  | { ok: false; why: 'accessibility' | 'secure' | 'unknown' }
  | { did: 'pasted' } | { did: 'refused' }
  | { did: 'copied'; why: 'focus' | 'layout' | 'limit' }

const obj = (line: string): Record<string, unknown> | null => {
  if (line.length > 200_000) return null
  try { const v = JSON.parse(line) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null } catch { return null }
}
const ERRORS = ['mic', 'ondevice', 'speech', 'limit'] as const

export function parseMicLine(line: string): MicEvent | null {
  const o = obj(line)
  if (!o) return null
  if (o.t === 'ready' || o.t === 'listening' || o.t === 'done') return { t: o.t }
  if (o.t === 'final' && typeof o.text === 'string') return { t: 'final', text: o.text }
  // Any other message (e.g. a startup speech-permission error) is just 'speech': the raw text is never carried.
  if (o.t === 'error') return { t: 'error', message: (ERRORS as readonly unknown[]).includes(o.message) ? (o.message as (typeof ERRORS)[number]) : 'speech' }
  return null
}

export function parseActLine(line: string): ActReply | null {
  const o = obj(line)
  if (!o) return null
  if (o.ok === true) return { ok: true }
  if (o.ok === false && (o.why === 'accessibility' || o.why === 'secure' || o.why === 'unknown')) return { ok: false, why: o.why }
  if (o.did === 'pasted' || o.did === 'refused') return { did: o.did }
  if (o.did === 'copied' && (o.why === 'focus' || o.why === 'layout' || o.why === 'limit')) return { did: 'copied', why: o.why }
  return null
}

// ---- controller ----
export type ActMsg = { op: 'capture' } | { op: 'paste' | 'copy'; text: string }
export interface ActPort { call(m: ActMsg): Promise<ActReply | null>; close(): void }
export interface SttPort { send(kind: 'M' | 'C' | 'D'): void; close(): void }
export interface DictationDeps {
  spawnAct(onExit: () => void): Promise<ActPort>
  spawnStt(on: (e: MicEvent) => void, onExit: () => void): Promise<SttPort>
  /** Pill text; '' clears. */
  show(text: string): void
  halted(): boolean
  /** Returns a cancel function. */
  after(ms: number, fn: () => void): () => void
}

const MIC_FAIL = { mic: 'Mic not allowed', ondevice: 'Needs on-device speech', speech: 'Speech failed', limit: 'Time limit' } as const
const DID = { pasted: 'Pasted', refused: 'Not pasted: secure field' } as const

export function createDictationController(d: DictationDeps) {
  let state: 'idle' | 'starting' | 'listening' | 'finishing' = 'idle'
  let gen = 0
  let locked = false
  let act: ActPort | null = null
  let stt: SttPort | null = null
  let parts: string[] = []
  let limit = false
  let timers: (() => void)[] = []
  let unstatus: (() => void) | null = null

  const note = (text: string) => { unstatus?.(); d.show(text); unstatus = text ? d.after(STATUS_MS, () => { unstatus = null; d.show('') }) : null }
  /** The single way out: stops timers, kills both children, drops the text. Late events see a new generation and are ignored. */
  const end = (msg = '') => {
    gen++
    for (const t of timers) t()
    timers = []
    const a = act, s = stt
    act = stt = null
    state = 'idle'
    parts = []
    limit = false
    try { s?.send('D') } catch { /* gone */ }
    s?.close(); a?.close()
    note(msg)
  }
  const watchdog = (g: number) => timers.push(d.after(FINISH_MS, () => { if (g === gen) end('Dictation stopped') }))

  function stopListening(g: number) {
    state = 'finishing'
    d.show('Finishing')
    stt?.send('C')
    watchdog(g)
  }

  async function finish(g: number) {
    const lim = limit
    const text = cleanDictation(parts.join(' '))
    const a = act
    const s = stt
    stt = null // its exit is expected from here
    s?.close()
    for (const t of timers) t()
    timers = []
    if (!text || !a) return end('Heard nothing')
    // Last gate: halted or locked since the stop press means nothing is inserted.
    if (d.halted() || locked) return end()
    watchdog(g)
    const r = await a.call({ op: lim ? 'copy' : 'paste', text })
    if (g !== gen) return
    if (!r) return end('Dictation stopped')
    if ('did' in r) return end(r.did === 'copied' ? (lim ? 'Time limit, copied' : r.why === 'layout' ? 'Copied, keyboard layout' : 'Copied, focus changed') : DID[r.did])
    end('Dictation stopped')
  }

  function onMic(g: number, e: MicEvent) {
    if (g !== gen) return
    if (e.t === 'listening' && state === 'starting') {
      state = 'listening'
      d.show('Listening')
      // Text auto-inserts only after the owner's own stop press: a forgotten toggle has been recording the room, so the limit copies.
      timers.push(d.after(MAX_CAPTURE_MS, () => { if (g === gen && state === 'listening') { limit = true; stopListening(g) } }))
    } else if (e.t === 'final' && (state === 'listening' || state === 'finishing')) parts.push(e.text)
    else if (e.t === 'done' && state === 'finishing') void finish(g)
    else if (e.t === 'error') end(MIC_FAIL[e.message])
  }

  async function begin() {
    const g = ++gen
    state = 'starting'
    note('')
    let a: ActPort
    try { a = await d.spawnAct(() => { if (g === gen) end('Dictation stopped') }) } catch { if (g === gen) end('Dictation unavailable'); return }
    if (g !== gen) { a.close(); return }
    act = a
    const r = await a.call({ op: 'capture' })
    if (g !== gen) return
    if (!r) return end('Dictation stopped')
    if ('ok' in r && !r.ok) return end(r.why === 'accessibility' ? 'Needs Accessibility' : r.why === 'secure' ? 'Not in a password field' : 'Dictation unavailable')
    if (!('ok' in r)) return end('Dictation unavailable')
    let s: SttPort
    try { s = await d.spawnStt((e) => onMic(g, e), () => { if (g === gen && !(state === 'finishing' && !stt)) end('Dictation stopped') }) } catch { if (g === gen) end('Dictation unavailable'); return }
    if (g !== gen) { s.close(); return }
    stt = s
    s.send('M')
  }

  return {
    state: () => state,
    press() {
      if (state === 'idle') {
        if (d.halted()) return note('Stopped')
        if (locked) return note('Screen locked')
        void begin()
      } else if (state === 'starting') end()
      else if (state === 'listening') stopListening(gen)
    },
    /** Halt, lock, suspend, disable, plugin stop, and the like: nothing is inserted or copied. */
    cancel() { if (state !== 'idle') end() },
    setLocked(on: boolean) { locked = on; if (on && state !== 'idle') end() },
  }
}
