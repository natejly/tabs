// This Mac's voice for Talk mode: macOS `say`, rendered to WAV so the page can play it. Pure (no electron imports) so tests can use fakes.
import { NATURAL_WPM, toSpeakable } from '@boathouse/protocol'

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
