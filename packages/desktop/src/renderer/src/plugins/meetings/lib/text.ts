import { SETTINGS_PATHS } from '@boathouse/protocol'
// Copy and tiny formatters for the meetings UI (pure).
export const MIC_ONLY_NOTE = 'Recording your microphone only. Others are heard only if your speakers are audible to the mic; use headphones and you will miss them. Set up system audio in ' + SETTINGS_PATHS.meetings + '.'
export const CONSENT_TEXT = "Tell the people on the call you are recording and transcribing. The law in many places requires everyone's consent."
export const CONSENT_LINE = "Heads up, I'm recording and transcribing this call for my notes. Is everyone okay with that?"
export const NO_KEY_HINT = 'Set up transcription on the Meetings page'
export const LOST_AUDIO = 'Some audio could not be transcribed'

/** 725000 -> "12:05"; an hour or more -> "1:02:05". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`
}
export const pillLabel = (ms: number, hasThem: boolean): string => `Recording ${clock(ms)} · ${hasThem ? 'Me + Them' : 'Me'}`
/** Live label while the notes are being written; the local engine can lag a long recording. */
export const writingLabel = (pending?: number): string => (pending && pending > 0 ? `Transcribing ${pending} more chunk${pending === 1 ? '' : 's'}…` : 'Writing your notes…')

/** `meeting:<id>?t=<ms>` (a transcript link in markdown) -> { id, t }; null for anything else. */
export function parseMeetingLink(href: string | undefined): { id: string; t: number } | null {
  const m = /^meeting:([^?#\s]+)(?:\?t=(\d+))?$/.exec(href ?? '')
  return m ? { id: m[1]!, t: Number(m[2] ?? 0) } : null
}

/** The segment whose t0 is closest to `t` ms (null when there are none). */
export function nearestSegment<S extends { t0: number }>(segments: S[], t: number): S | null {
  let best: S | null = null
  for (const s of segments) if (!best || Math.abs(s.t0 - t) < Math.abs(best.t0 - t)) best = s
  return best
}
