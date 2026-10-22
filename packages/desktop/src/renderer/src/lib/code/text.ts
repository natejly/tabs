import type { CodeSession, CodeSessionState } from '@grokbot/protocol'

type S = Pick<CodeSession, 'state' | 'holdReason'>
const STATE: Record<CodeSessionState, string> = { queued: 'Queued', running: 'Running', waiting: 'Waiting for you', idle: 'Idle', stopped: 'Stopped', failed: 'Failed' }
export const stateLabel = (s: S): string => (s.state === 'queued' && s.holdReason ? (s.holdReason === 'memory' ? 'Held: low memory' : 'Held: too many running') : STATE[s.state] ?? s.state)
/** `.badge` tone for a session state. */
export const stateBadge = (state: CodeSessionState): string => (state === 'running' ? 'info' : state === 'waiting' ? 'warn' : state === 'failed' ? 'bad' : '')
/** `.badge` tone for a merge job state. */
export const mergeBadge = (state: string): string => (state === 'passed' || state === 'merged' || state === 'pushed' ? 'ok' : state === 'failed' || state === 'conflict' ? 'bad' : state === 'running' ? 'info' : '')
export const usd = (n: number): string => `$${n.toFixed(2)}`
/** Branch-name suggestion from a title or prompt: matches the server's /^[\w.-]{1,64}$/. */
export const slugBranch = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
/** A subprocess is attached and the session has started (not just queued). */
export const isLive = (s: Pick<CodeSession, 'live' | 'state'>): boolean => s.live && s.state !== 'queued'

/** Hint on merge/QA buttons while a turn is in flight (the server answers 409). */
export const WAIT = 'Wait for the turn to finish (or stop the session)'
