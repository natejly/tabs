import type { AppleSpeechPrefs } from '@boathouse/protocol'
import { clipToWav } from './wav'

/** Which Apple locale reads this dictation: the one picked in Settings, else the Voice language (`auto` follows the system language), else null when Apple does not support it. */
export function appleLocale(prefs: Pick<AppleSpeechPrefs, 'locale'>, language: string, systemLanguage: string, supported: readonly string[]): string | null {
  const has = (l: string) => supported.find((s) => s.toLowerCase() === l.toLowerCase())
  if (prefs.locale) return has(prefs.locale) ?? null
  const want = language === 'auto' ? systemLanguage : language
  const exact = has(want)
  if (exact) return exact
  const base = want.split('-')[0]!.toLowerCase()
  // Prefer the system region ("en-GB" on a British Mac), then any region of that language.
  const sys = supported.find((s) => s.toLowerCase().startsWith(`${base}-`) && s.toLowerCase() === systemLanguage.toLowerCase())
  return sys ?? supported.find((s) => s.toLowerCase().startsWith(`${base}-`)) ?? null
}

export const APPLE_FAILURE = {
  unavailable: 'Apple speech is not available on this Mac. Pick another engine in Settings > Voice.',
  'unsupported-locale': 'Apple speech does not support that language. Pick another in Settings > Voice.',
  failed: 'Apple speech failed. Try again.',
} as const

/** Prepares the locale (the first use downloads Apple's model) and transcribes the clip on this Mac. Throws a plain sentence on failure. */
export async function appleTranscribe(blob: Blob, locale: string): Promise<string> {
  const a = window.desktop.appleSpeech
  if (!a) throw new Error(APPLE_FAILURE.unavailable)
  const wav = await clipToWav(blob)
  const ready = await a.prepare(locale)
  if (!ready.ok) throw new Error(APPLE_FAILURE[ready.code])
  const r = await a.transcribe(ready.value, new Uint8Array(await wav.arrayBuffer()))
  if (!r.ok) throw new Error(APPLE_FAILURE[r.code])
  return r.value.trim()
}
