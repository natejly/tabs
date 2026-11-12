import type { Mood } from '../../components/crewmate'

/** What a call is doing, as the call screen and the notch show it. `muted` and `ended` win over the phase. */
export type CallStage = 'listening' | 'thinking' | 'speaking' | 'muted' | 'ended'

export interface CallView {
  /** Crewmate engine mood. */
  mood: Mood
  /** Gentle talk bob (off with reduced motion, which the Crewmate engine already honours). */
  talk: boolean
  /** Small caps line under the character. */
  label: string
  /** The ring pulses with the owner's mic level. */
  ring: boolean
  /** Thinking dots under the label. */
  dots: boolean
  /** Level bars (the owner while listening, the Bot while speaking). */
  bars: boolean
  /** Header chip: live dot color token and text. */
  live: { tone: 'ok' | 'warn' | 'off'; text: string }
}

export function callStage(phase: 'listening' | 'thinking' | 'speaking', muted: boolean, ended: boolean): CallStage {
  return ended ? 'ended' : muted ? 'muted' : phase
}

export const CALL_VIEW: Record<CallStage, CallView> = {
  listening: { mood: 'thinking', talk: false, label: 'Listening', ring: true, dots: false, bars: true, live: { tone: 'ok', text: 'Live' } },
  thinking: { mood: 'thinking', talk: false, label: 'Coming forward', ring: false, dots: true, bars: false, live: { tone: 'ok', text: 'Live' } },
  speaking: { mood: 'happy', talk: true, label: 'Speaking', ring: false, dots: false, bars: true, live: { tone: 'ok', text: 'Live' } },
  muted: { mood: 'sleepy', talk: false, label: 'Paused · not hearing you', ring: false, dots: false, bars: false, live: { tone: 'warn', text: 'Mic off' } },
  ended: { mood: 'done', talk: false, label: 'Finished', ring: false, dots: false, bars: false, live: { tone: 'off', text: 'Call ended' } },
}

/** m:ss for the call clock. */
export const callClock = (ms: number): string => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

/** The ring's scale from the owner's mic RMS (about 0..0.15 speech) to 1..1.12, so a loud voice pushes it out. Reduced motion draws it static at 1. */
export const ringScale = (rms: number, reduced: boolean): number => (reduced ? 1 : 1 + Math.min(1, Math.max(0, rms) * 8) * 0.12)
