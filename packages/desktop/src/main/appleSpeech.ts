// Apple's on-device speech (macOS 26 and later): the main side of the boathouse-apple-speech helper. No electron imports: the host injects the helper path and the process runner.
// Three calls (locales, prepare, transcribe), each a one-shot child process. The page sends a 16 kHz mono WAV; it is checked here, written to a private temp file and deleted after.
import type { AppleSpeechResult } from '@boathouse/protocol'

export const SAMPLE_RATE = 16_000
/** Five minutes of 16-bit mono (the Voice limit) plus a header. */
export const MAX_WAV_BYTES = 44 + 5 * 60 * SAMPLE_RATE * 2 + 1024
const PREPARE_TIMEOUT_MS = 10 * 60_000 // the first use of a language downloads Apple's model
const LIST_TIMEOUT_MS = 10_000
const MIN_TRANSCRIBE_MS = 5 * 60_000
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/

/** Darwin 25 is macOS 26, the helper's deployment target. */
export const supportsAppleSpeech = (platform: string, kernelRelease: string): boolean => platform === 'darwin' && Number.parseInt(kernelRelease, 10) >= 25

/** True for a 16-bit mono 16 kHz PCM WAV of a sane size, the only thing the helper is given. */
export function checkWav(b: Uint8Array): boolean {
  if (b.byteLength < 46 || b.byteLength > MAX_WAV_BYTES) return false
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const tag = (o: number, s: string) => [...s].every((c, i) => v.getUint8(o + i) === c.charCodeAt(0))
  return tag(0, 'RIFF') && tag(8, 'WAVE') && tag(12, 'fmt ') && v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === SAMPLE_RATE && v.getUint16(34, true) === 16
}

export type RunOutcome = { code: number; stdout: string } | 'timeout' | 'error'
export interface AppleSpeechDeps {
  /** The helper binary, or undefined when this Mac or build has none. */
  helper(): string | undefined
  run(bin: string, args: string[], timeoutMs: number): Promise<RunOutcome>
  /** Writes the bytes to a private temp file; `done` deletes it. */
  tempWav(bytes: Uint8Array): Promise<{ path: string; done(): void }>
}

const UNAVAILABLE: AppleSpeechResult = { ok: false, code: 'unavailable' }
const FAILED: AppleSpeechResult = { ok: false, code: 'failed' }

function value(stdout: string): string | null {
  try { const v = (JSON.parse(stdout) as { value?: unknown }).value; return typeof v === 'string' ? v : null } catch { return null }
}

export function createAppleSpeech(d: AppleSpeechDeps) {
  let locales: string[] | undefined
  const prepared = new Map<string, AppleSpeechResult>()
  const pending = new Map<string, Promise<AppleSpeechResult>>()

  async function call(args: string[], timeoutMs: number): Promise<AppleSpeechResult> {
    const bin = d.helper()
    if (!bin) return UNAVAILABLE
    const r = await d.run(bin, args, timeoutMs)
    if (r === 'timeout' || r === 'error') return FAILED
    if (r.code === 0) { const v = value(r.stdout); return v === null ? FAILED : { ok: true, value: v } }
    if (r.code === 2) return { ok: false, code: 'unsupported-locale' }
    return r.code === 3 ? UNAVAILABLE : FAILED
  }

  return {
    /** Supported BCP-47 locales; empty without the helper. Only a definite answer is kept: a slow or failed probe is asked again. */
    async available(): Promise<string[]> {
      if (locales) return locales
      if (!d.helper()) return (locales = [])
      const r = await call(['available'], LIST_TIMEOUT_MS)
      if (r.ok) locales = r.value.split(',').filter(Boolean)
      else if (r.code === 'unavailable') locales = []
      return locales ?? []
    },
    /** One download per locale at a time; a good answer is remembered until a transcription of that locale fails. */
    prepare(locale: string): Promise<AppleSpeechResult> {
      if (!LOCALE.test(locale)) return Promise.resolve({ ok: false, code: 'unsupported-locale' })
      const done = prepared.get(locale)
      if (done) return Promise.resolve(done)
      let p = pending.get(locale)
      if (!p) {
        p = call(['prepare', locale], PREPARE_TIMEOUT_MS).then((r) => { if (r.ok || r.code === 'unsupported-locale') prepared.set(locale, r); return r }).finally(() => pending.delete(locale))
        pending.set(locale, p)
      }
      return p
    },
    async transcribe(locale: string, wav: Uint8Array): Promise<AppleSpeechResult> {
      if (!LOCALE.test(locale)) return { ok: false, code: 'unsupported-locale' }
      if (!checkWav(wav)) return FAILED
      if (!d.helper()) return UNAVAILABLE
      const seconds = (wav.byteLength - 44) / (SAMPLE_RATE * 2)
      let t: Awaited<ReturnType<AppleSpeechDeps['tempWav']>>
      try { t = await d.tempWav(wav) } catch { return FAILED }
      try {
        const r = await call(['transcribe', locale, t.path], Math.max(MIN_TRANSCRIBE_MS, seconds * 1000))
        if (!r.ok) for (const [k, v] of prepared) if (k === locale || (v.ok && v.value === locale)) prepared.delete(k)
        return r
      } finally { t.done() }
    },
  }
}
