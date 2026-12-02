import type { CodePhase, CodeSession } from '@boathouse/protocol'
import { PHASE_VOCAB, type Tone } from './cardModel'
import { phaseOf } from './tab/model'

/**
 * The one reading of "what is this session doing", for the tab header and the Sessions list alike.
 * The stored phase calls every live session "running" (an owner-opened one stays live between turns), so idle, a failed turn and a usage-limit wait are told apart here from the record's state, error and step.
 */
export type StatusKind = 'running' | 'idle' | 'needs-you' | 'waiting' | 'failed' | 'ready' | 'stopped' | 'done'
export interface Status { kind: StatusKind; label: string; tone: Tone; phase: CodePhase; /** "17:25" for a usage-limit wait. */ until?: string }
export type StatusSrc = Pick<CodeSession, 'phase' | 'state' | 'live' | 'files' | 'step' | 'error' | 'waiting' | 'notice'>

/** The "Resumes at HH:MM" the server writes as the step of a usage-limit wait. */
export const limitUntil = (s: Pick<StatusSrc, 'state' | 'waiting' | 'step' | 'live'>): string | undefined => (s.live && s.state === 'waiting' && !s.waiting ? /^Resumes at (\d{1,2}:\d{2})/.exec(s.step ?? '')?.[1] : undefined)

export function statusOf(s: StatusSrc): Status {
  const phase = phaseOf(s)
  const until = limitUntil(s)
  if (s.live && s.state === 'waiting' && s.notice?.kind === 'offline') return { kind: 'waiting', label: `Waiting for ${s.notice.machine ?? 'its computer'}`, tone: undefined, phase } // its computer is away: not "needs you"
  if (until) return { kind: 'waiting', label: `Waiting until ${until}`, tone: undefined, phase, until }
  if (s.live && s.state === 'idle' && s.error) return { kind: 'failed', ...PHASE_VOCAB.failed, phase } // the turn ended in an error: it is not idle
  if (phase === 'running') {
    if (s.live && s.state === 'idle') return { kind: 'idle', label: 'Idle', tone: undefined, phase }
    return { kind: 'running', label: !s.step || s.step === 'Starting' ? 'Starting' : PHASE_VOCAB.running.label, tone: PHASE_VOCAB.running.tone, phase }
  }
  const kind: StatusKind = phase === 'needs_you' ? 'needs-you' : phase === 'failed' ? 'failed' : phase === 'ready' ? 'ready' : phase === 'stopped' ? 'stopped' : 'done'
  return { kind, ...PHASE_VOCAB[phase], phase }
}

/** The header offers Review once the session has stopped working and left changes behind (finished, or live and idle between turns). */
export const reviewable = (kind: string, files: number): boolean => files > 0 && (kind === 'ready' || kind === 'idle' || kind === 'done')
