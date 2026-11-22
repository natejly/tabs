// Pure voice helpers (no electron imports) so they can be unit-tested with fakes.
import { MAX_WPM, MIN_WPM, DEFAULT_VOICE_SETTINGS, NATURAL_WPM, toSpeakable, VOICE_MODEL_MODES, type ListenMode, type VoiceEngineChoice, type VoiceSettings } from '@boathouse/protocol'
import { permissionAllowed, type PermDetails } from './permissions'

// ---- settings ----
const SHORTCUT_MAX = 64
const NAME_RE = /^[\w .()'-]{1,80}$/
const ENGINES: VoiceEngineChoice[] = ['auto', 'local', 'openai']
const engine = (v: unknown): v is VoiceEngineChoice => (ENGINES as unknown[]).includes(v)

/** Old engine picks (`auto`, `s2s`, `pipeline`, `speech-to-speech`) are the pipeline, which listens continuously. */
export function migrateHandsFree(val: unknown): ListenMode | null {
  if (val === 'always' || val === 'ptt') return val
  if (val === 'auto' || val === 's2s' || val === 'pipeline' || val === 'speech-to-speech') return 'always'
  return null
}

export function voiceWithDefaults(raw: unknown): VoiceSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<VoiceSettings>
  const v = validateVoicePatch(r)
  return { ...DEFAULT_VOICE_SETTINGS, ...('patch' in v ? v.patch : {}) }
}

/** Checks each supplied key; unknown keys are rejected. Does not check shortcut registrability (see validateAccelerator). */
export function validateVoicePatch(p: unknown): { patch: Partial<VoiceSettings> } | { error: string } {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'Invalid settings' }
  const o = p as Record<string, unknown>
  const out: Partial<VoiceSettings> = {}
  for (const [k, val] of Object.entries(o)) {
    if (val === undefined) continue
    switch (k) {
      case 'shortcut':
      case 'pttShortcut': {
        if (typeof val !== 'string') return { error: 'Invalid shortcut' }
        const r = validateAccelerator(val)
        if (!r.ok) return { error: r.error }
        out[k] = val.trim()
        break
      }
      case 'talk': if (typeof val !== 'boolean') return { error: 'Invalid value for talk' }; out.talk = val; break
      case 'wake': if (typeof val !== 'boolean') return { error: 'Invalid value for wake' }; out.wake = val; break
      case 'engine': if (val !== 'local' && val !== 'openai') return { error: 'Invalid engine' }; out.engine = val; break
      case 'stt': if (!engine(val)) return { error: 'Invalid dictation engine' }; out.stt = val; break
      case 'transcriber': if (val !== 'live' && val !== 'apple') return { error: 'Invalid transcriber' }; out.transcriber = val; break
      case 'tts': if (!engine(val)) return { error: 'Invalid speech engine' }; out.tts = val; break
      case 'sayVoice': if (typeof val !== 'string' || (val !== '' && !NAME_RE.test(val))) return { error: 'Invalid voice' }; out.sayVoice = val || undefined; break
      case 'openaiVoice': if (typeof val !== 'string' || !NAME_RE.test(val)) return { error: 'Invalid voice' }; out.openaiVoice = val; break
      case 'vadSilenceMs':
        if (typeof val !== 'number' || !Number.isInteger(val) || val < 300 || val > 2000) return { error: 'Silence must be 300 to 2000 ms' }
        out.vadSilenceMs = val
        break
      case 'voiceModel': if (!(VOICE_MODEL_MODES as unknown[]).includes(val)) return { error: 'Invalid voice model' }; out.voiceModel = val as VoiceSettings['voiceModel']; break
      case 'talkMode': if (val !== 'standard' && val !== 'realtime') return { error: 'Invalid talk mode' }; out.talkMode = 'standard'; break
      case 'handsFree': {
        const m = migrateHandsFree(val)
        if (!m) return { error: 'Invalid hands-free mode' }
        out.handsFree = 'always' // hands-free is always on; old 'ptt' values are ignored
        break
      }
      case 'speechWpm':
        if (typeof val !== 'number' || !Number.isInteger(val) || val < MIN_WPM || val > MAX_WPM) return { error: `Speed must be ${MIN_WPM} to ${MAX_WPM} words per minute` }
        out.speechWpm = val
        break
      default: return { error: `Unknown setting ${k}` }
    }
  }
  return { patch: out }
}

// ---- accelerators ----
export const STOP_ALL_ACCELERATOR = 'CommandOrControl+Alt+Shift+.'
const MOD_ALIAS: Record<string, 'mod' | 'alt' | 'shift' | 'super'> = {
  cmd: 'mod', command: 'mod', ctrl: 'mod', control: 'mod', commandorcontrol: 'mod', cmdorctrl: 'mod',
  alt: 'alt', option: 'alt', shift: 'shift', super: 'super', meta: 'super',
}

/** Canonical form: sorted modifier set + case-folded key; null when there is no single key. */
export function normalizeAccelerator(accel: string): { mods: string[]; key: string } | null {
  const parts = accel.split('+').map((s) => s.trim())
  // a literal "+" key is written "Plus"; an empty part means malformed input.
  if (parts.length < 1 || parts.some((s) => !s)) return null
  const key = parts[parts.length - 1].toLowerCase()
  if (key in MOD_ALIAS) return null
  const mods = new Set<string>()
  for (const m of parts.slice(0, -1)) {
    const a = MOD_ALIAS[m.toLowerCase()]
    if (!a) return null
    mods.add(a)
  }
  return { mods: [...mods].sort(), key }
}

export function validateAccelerator(accel: string): { ok: true } | { error: string; ok: false } {
  if (typeof accel !== 'string' || accel.length > SHORTCUT_MAX) return { ok: false, error: 'Not a valid shortcut' }
  const n = normalizeAccelerator(accel)
  if (!n) return { ok: false, error: 'Not a valid shortcut' }
  // Shift alone still types the character, so it does not count.
  if (!n.mods.some((m) => m !== 'shift')) return { ok: false, error: 'Use at least one modifier such as Command, Option or Control' }
  const stop = normalizeAccelerator(STOP_ALL_ACCELERATOR)!
  if (n.key === stop.key && n.mods.join() === stop.mods.join()) return { ok: false, error: 'That shortcut is reserved for Stop all' }
  return { ok: true }
}

/** Minimal slice of Electron's globalShortcut. */
export interface ShortcutApi { register(accel: string, cb: () => void): boolean; unregister(accel: string): void }

/** Owns exactly one binding; never touches other registrations (no unregisterAll). */
export function createQuickShortcut(gs: ShortcutApi, onTrigger: () => void) {
  let current: string | null = null
  return {
    get current() { return current },
    register(accel: string): { ok: boolean; error?: string } {
      const v = validateAccelerator(accel)
      if (!v.ok) return { ok: false, error: v.error }
      if (accel === current) return { ok: true }
      let done = false
      try { done = gs.register(accel, onTrigger) } catch { done = false }
      if (!done) return { ok: false, error: 'in use' }
      if (current) gs.unregister(current)
      current = accel
      return { ok: true }
    },
    release(): void {
      if (current) gs.unregister(current)
      current = null
    },
  }
}

// ---- microphone permission ----
/**
 * The one shared session rule (permissions.ts: clipboard write, audio-only media, the app's own main frame, never canvas: frames
 * or remote content) plus: the microphone only for our own windows (main + quick entry), since file:// can't tell windows apart.
 */
export function mediaAllowed(permission: string, wcId: number | null | undefined, d: PermDetails | undefined, trustedIds: Iterable<number>, devUrl?: string): boolean {
  if (!permissionAllowed(permission, d, wcId != null, devUrl)) return false
  if (permission !== 'media') return true
  if (d!.mediaTypes && (d!.mediaTypes.length !== 1 || d!.mediaTypes[0] !== 'audio')) return false
  return [...trustedIds].includes(wcId!)
}

// ---- local speech (macOS `say`) ----
export const SAY_PATH = '/usr/bin/say'
export interface SayChild { stdin: { end(data: string): void; on?(ev: 'error', cb: () => void): void } | null; kill(): void }
/** Subset of child_process.execFile: callback fires on exit (err set on failure/kill). */
export type ExecFileFn = (file: string, args: string[], cb: (err: Error | null, stdout: string) => void) => SayChild

const TEXT_MAX = 4000
const NATURAL_SAY = ['Samantha', 'Ava (Premium)', 'Ava', 'Zoe (Premium)', 'Zoe']

/** Saved voice if it is installed. With none saved, the most natural installed voice from `NATURAL_SAY`. */
export function preferredSayVoice(names: string[], wanted?: string): string | undefined {
  if (wanted && names.includes(wanted)) return wanted
  if (wanted) return undefined
  return NATURAL_SAY.find((n) => names.includes(n))
}
/** macOS `say -r` is words per minute. The voice's own default is often sluggish or brisk; this is conversational. */
export const SAY_WPM = NATURAL_WPM
export function parseVoices(out: string): { name: string; lang: string }[] {
  const voices: { name: string; lang: string }[] = []
  for (const line of out.split('\n')) {
    const m = /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]+)\s+#/.exec(line)
    if (m) voices.push({ name: m[1].trim(), lang: m[2] })
  }
  return voices
}

/** Voices in the owner's language plus English, capped. */
export function filterVoices(all: { name: string; lang: string }[], locale: string, cap = 40) {
  const want = new Set(['en', locale.toLowerCase().split(/[-_]/)[0]])
  return all.filter((v) => want.has(v.lang.toLowerCase().split(/[-_]/)[0])).slice(0, cap)
}

export function createSpeaker(opts: {
  execFile: ExecFileFn; getVoice: () => string | undefined; getWpm?: () => number; locale?: string; platform?: string
  /** For `render`: a fresh temp path, and reading then removing it. */
  tmpPath?: () => string; readAndRemove?: (path: string) => Promise<Uint8Array | null>
}) {
  const supported = (opts.platform ?? process.platform) === 'darwin'
  let cache: Promise<{ name: string; lang: string }[]> | null = null
  let active: { child: SayChild; done: () => void } | null = null
  let gen = 0 // bumped by every stop(): a say() that was still looking up voices when stop() ran must not start afterwards

  const all = () => (cache ??= new Promise((resolve) => {
    try { opts.execFile(SAY_PATH, ['-v', '?'], (err, out) => resolve(err ? [] : parseVoices(String(out)))) } catch { resolve([]) }
  }))
  // Only retain a successful listing; an empty one is retried next time.
  const voices = async () => { const v = await all(); if (!v.length) cache = null; return v }

  function stop(): void {
    gen++
    const a = active
    active = null
    if (!a) return
    try { a.child.kill() } catch { /* already gone */ }
    a.done()
  }

  async function args(t: string): Promise<string[] | null> {
    const my = gen
    const names = (await voices()).map((v) => v.name)
    if (gen !== my) return null
    const chosen = preferredSayVoice(names, opts.getVoice())
    const rate = opts.getWpm?.()
    const wpm = typeof rate === 'number' && Number.isInteger(rate) && rate >= 120 && rate <= 220 ? rate : SAY_WPM
    return [...(chosen ? ['-v', chosen] : []), '-r', String(wpm)]
  }

  return {
    stop,
    /**
     * Local speech as WAV bytes instead of `say` playing them itself. The renderer plays them through Web Audio, the same
     * output Chromium's echo canceller uses as its reference, so the mic does not hear the Bot's own voice. Null when it can't.
     */
    async render(text: string): Promise<Uint8Array | null> {
      if (!supported || typeof text !== 'string' || !opts.tmpPath || !opts.readAndRemove) return null
      const t = toSpeakable(text).slice(0, TEXT_MAX)
      if (!t.trim()) return null
      const my = gen
      const a = await args(t)
      if (!a || gen !== my) return null
      const out = opts.tmpPath()
      const ok = await new Promise<boolean>((resolve) => {
        try {
          const child = opts.execFile(SAY_PATH, [...a, '-o', out, '--file-format=WAVE', '--data-format=LEI16@22050', '-f', '-'], (err) => resolve(!err))
          child.stdin?.on?.('error', () => {})
          child.stdin?.end(t)
        } catch { resolve(false) }
      })
      const bytes = await opts.readAndRemove(out)
      return ok && gen === my ? bytes : null
    },
    async listVoices() { return supported ? filterVoices(await voices(), opts.locale ?? 'en') : [] },
    /** Resolves when speech finished or was stopped; never rejects. */
    async say(text: string): Promise<void> {
      if (!supported || typeof text !== 'string') return
      const t = toSpeakable(text).slice(0, TEXT_MAX)
      if (!t.trim()) return
      stop() // one utterance at a time
      const my = gen
      const wanted = opts.getVoice()
      const names = (await voices()).map((v) => v.name)
      if (gen !== my) return // stopped (barge-in, End) or superseded while awaiting
      const chosen = preferredSayVoice(names, wanted)
      const rate = opts.getWpm?.()
      const wpm = typeof rate === 'number' && Number.isInteger(rate) && rate >= 120 && rate <= 220 ? rate : SAY_WPM
      const args = [...(chosen ? ['-v', chosen] : []), '-r', String(wpm), '-f', '-']
      return new Promise<void>((resolve) => {
        let me: { child: SayChild; done: () => void } | null = null
        const done = () => { if (active === me) active = null; resolve() }
        try {
          const child = opts.execFile(SAY_PATH, args, () => done())
          me = { child, done }
          active = me
          child.stdin?.on?.('error', () => {})
          child.stdin?.end(t)
        } catch { resolve() }
      })
    },
  }
}
