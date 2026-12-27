import { codeBotsOf, codeNoteAllowed } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { assertAttended } from './attended.js'
import { notifyMode } from './codenotify.js'
import { planOpen } from './plan.js'
import { isStarting, liveQuery, resume, startError, steer } from './runner.js'
import { modeLevel, skipOn } from './startmode.js'
import { sessions, type Rec } from './store.js'

/**
 * What another plugin may ask about a session, and the one thing it may start (manifest `serve`). Any plugin can make the call, so it names a session and
 * nothing else: no words to send, no folder to open.
 */
export interface SessionFacts {
  id: string
  /** Its own state, read for someone who waits for it: `failed` also when its last turn ended in an error and its process stayed up, `queued` while it is being started. */
  state: Rec['state']
  /** Deleted, archived or put away: nobody waits for it. */
  gone: boolean
  /** Continued on another engine or moved to another computer: the work goes on in the other session, and this one can never be started again. */
  handedOn: boolean
  /** That other session, when it is on this computer. */
  handedTo?: string
  /** Why its last start failed before anything ran. Tabs' own words: what the session itself said is never told here. */
  startError?: string
  /** The owner stopped it, or pressed Stop on it after it had failed. */
  stopped: boolean
  /** A workflow step or another session's helper: whoever started it hears how it ended and decides what comes next. */
  driven: boolean
  bots: string[]
  /** The owner wants to hear about failed coding sessions (Settings > Coding > Notifications). */
  notes: boolean
}

const driven = (s: Rec): boolean => !!s.noSkip || !!s.delegatedBy
const gone = (s: Rec): boolean => !!(s.archivedAt || s.discardedAt || s.settledAt)
/** `waiting` for a usage limit to lift or a computer to come back: it goes on by itself, so its turn is still running and nobody has been asked anything. A snoozed limit waits for the owner. */
const pausing = (s: Rec): boolean => s.state === 'waiting' && ((!!s.limitWait && !s.limitWait.snooze) || s.notice?.kind === 'offline')

/** Its last turn ended in an error: the process is gone (`failed`), or it stayed up (or was closed later) with the error kept. The next turn clears that. */
const failedOn = (s: Rec): boolean => s.state === 'failed' || (s.state === 'idle' && !!s.error)

export function sessionFacts(ctx: Ctx, id: string): SessionFacts | undefined {
  const s = sessions(ctx).get(id), noStart = s && startError(s)
  return s && { id: s.id, state: pausing(s) ? 'running' : isStarting(id) ? 'queued' : failedOn(s) ? 'failed' : s.state, gone: gone(s), handedOn: !!s.continuedOn, ...(s.continuedOn && !s.continuedOn.machine ? { handedTo: s.continuedOn.sessionId } : {}), ...(noStart ? { startError: noStart } : {}), stopped: s.state === 'stopped' || !!s.stopAsked, driven: driven(s), bots: codeBotsOf(s), notes: codeNoteAllowed(notifyMode(ctx), 'failed') }
}

/** The owner's Stop on a session that had already failed or is only being started: nothing is running to stop, but something is, or may be, about to carry it on. */
export function noteStop(ctx: Ctx, id: string): void {
  const s = sessions(ctx).get(id)
  if (s && !s.stopAsked && (failedOn(s) || isStarting(id))) { s.stopAsked = true; sessions(ctx).put(s) }
}

/** The continuation is ours, not the caller's: it is sent as the server's own words, so nothing in the log reads as the owner's. */
export const CONTINUE_AFTER_FAILURE = 'This session stopped on an error. Continue where you left off, and check what is already done before you repeat a step.'

/**
 * Why nobody but the owner may start this session again right now. An unattended continuation has less room than the owner's Resume: it never runs a session
 * that asks for nothing (Full access, bypass), one the owner wants asked about everything, or one that waits for them (nor one whose sign-in only they may use:
 * `continueSession`, which has to wait for that answer).
 */
function unattendedProblem(ctx: Ctx, s: Rec): string | undefined {
  if (s.stopAsked) return 'you stopped it'
  if (driven(s)) return 'another task started it and follows it up'
  if (s.bypassPermissions || skipOn(ctx, s)) return 'it runs with full access, so only you can start it again'
  const bot = ctx.agents.get(s.agentId)
  if ([ctx.settings.get().autonomy, modeLevel(s), bot?.autonomy].includes('careful') || (bot && ctx.settings.askFirstFor(bot))) return 'it is set to ask first'
  if (s.waiting || s.queuePaused) return 'it is waiting for you'
  return undefined
}

/** Carry on a session that failed. `by` is 'owner' only when the owner asked (their button). Throws when it may not; every other check is the runner's own (Stop all, plugin on, memory, one worker per worktree, bypass at each start). */
export async function continueSession(ctx: Ctx, id: string, by?: 'owner'): Promise<void> {
  const failed = (): Rec => {
    const s = sessions(ctx).get(id)
    if (!s || gone(s)) throw new HttpError(409, 'That session is gone')
    if (!failedOn(s) || !s.sdkSessionId) throw new HttpError(409, 'That session cannot be continued. Open it to see why.')
    if (planOpen(ctx, s)) throw new HttpError(409, 'Answer the plan in that session first.')
    return s
  }
  const allowed = (): Rec => {
    const s = failed()
    const why = by === 'owner' ? undefined : unattendedProblem(ctx, s)
    if (why) throw new HttpError(409, `Not continued: ${why}.`)
    return s
  }
  const s = allowed()
  if (by !== 'owner') {
    try { await assertAttended(ctx, 'task', s) } catch { throw new HttpError(409, 'Not continued: only you can send work to its coding agent.') }
    allowed() // again: reading the sign-in takes time, and a Stop or a new permission mode in between counts
  }
  // The process is still up: the words are its next turn (`wait`: never typed into a terminal line the owner is in the middle of). A closed session is started again.
  if (liveQuery(ctx, id)) return steer(ctx, id, CONTINUE_AFTER_FAILURE, 'next', undefined, undefined, { from: 'system', quiet: true, wait: true })
  if (await resume(ctx, id, CONTINUE_AFTER_FAILURE, false, undefined, { from: 'system', quiet: true })) throw new HttpError(409, 'Memory is low. Try again once some is free.')
}
