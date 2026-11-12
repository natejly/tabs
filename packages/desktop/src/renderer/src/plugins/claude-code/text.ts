import type { CodeSession, CodeSessionState } from '@boathouse/protocol'
import { PHASE_VOCAB } from './cardModel'

type S = Pick<CodeSession, 'state'>
// Same words as the card and the Inbox (cardModel's table); `queued` and `idle` are process states that table has no phase for.
const STATE: Record<CodeSessionState, string> = { queued: 'Queued', running: PHASE_VOCAB.running.label, waiting: PHASE_VOCAB.needs_you.label, idle: 'Idle', stopped: PHASE_VOCAB.stopped.label, failed: PHASE_VOCAB.failed.label }
export const stateLabel = (s: S): string => STATE[s.state] ?? s.state
export const usd = (n: number): string => `$${n.toFixed(2)}`
/** Branch-name suggestion from a title or prompt: matches the server's /^[\w.-]{1,64}$/. */
export const slugBranch = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
/** A subprocess is attached and the session has started (not just queued). */
export const isLive = (s: Pick<CodeSession, 'live' | 'state'>): boolean => s.live && s.state !== 'queued'
