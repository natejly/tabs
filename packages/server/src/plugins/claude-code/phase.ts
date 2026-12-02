import type { CodePhase, CodeSession } from '@boathouse/protocol'

/** The one place a task's phase is decided. Pure: the same record always gives the same phase, so boot can recompute it safely. */
export function phaseOf(r: Pick<CodeSession, 'state' | 'live' | 'result' | 'discardedAt' | 'waiting' | 'notice'>): CodePhase {
  if (!r.live && (r.discardedAt || r.result?.mergedLocally || r.result?.pr?.state === 'merged' || r.result?.pr?.state === 'closed')) return 'done'
  if (r.state === 'failed') return 'failed'
  if (r.state === 'stopped') return 'stopped'
  if (r.live && r.state === 'waiting' && r.notice?.kind === 'offline' && !r.waiting) return 'running' // waiting for its computer, not for the owner
  if (r.state === 'waiting' || r.waiting?.kind === 'resume') return 'needs_you' // a post-restart resume card is still waiting on the owner
  if (r.live) return 'running' // queued, running, or an owner-attached live session sitting idle (it is still the owner's)
  const f = r.result
  // Nothing measured (or unreadable): say ready, never "no changes" on a guess.
  return f && f.commitsAhead === 0 && f.dirty === false ? 'no_changes' : 'ready'
}
