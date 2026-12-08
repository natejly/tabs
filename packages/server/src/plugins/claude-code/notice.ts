import type { CodeNotice } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import { announceProblem } from './codenotify.js'
import { save } from './save.js'
import { env as clock, sessions, type Rec } from './store.js'

/** System status (a restart, a crash, a computer that is offline, a failure) is not conversation: it lives on the record as one `notice` the tab shows as a status line, and at most ONE banner per problem. Never a transcript row. */
type Want = Pick<CodeNotice, 'kind' | 'text' | 'machine'>

/** Per session: the kinds already announced in this problem. A retry that says the same thing again stays silent until the problem is over (`endProblem`). */
const told = new CtxWeakMap<Map<string, Set<string>>>()
/** Sessions already told their computer is away: one banner per outage, however often the session is stopped and resumed meanwhile. Ends when the computer says hello (`outageOver`). */
const outages = new CtxWeakMap<Set<string>>()

const oneLine = (t: string): string => redactSecrets(t).replace(/\s+/g, ' ').trim().slice(0, 240)

/** Show the current problem, deduped in place: the same words again change nothing. Logged for debugging (audit), announced once per problem. */
export function setNotice(ctx: Ctx, s: Rec, want: Want, now = clock.now()): void {
  const text = oneLine(want.text)
  const cur = s.notice
  if (cur && cur.kind === want.kind && cur.text === text && cur.machine === want.machine) return
  s.notice = { kind: want.kind, text, ...(want.machine ? { machine: want.machine } : {}), at: now }
  try { ctx.audit.log('claude_code_notice', s.agentId, { sessionId: s.id, kind: want.kind, text }) } catch { /* no audit (tests, boot) */ }
  save(ctx, s, true)
  if (want.kind !== 'offline' && want.kind !== 'restarting') return // a failure is announced by its state (codenotify stateOf)
  if (want.kind === 'offline') {
    const o = outages.get(ctx) ?? (outages.set(ctx, new Set()), outages.get(ctx)!)
    if (o.has(s.id)) return
    o.add(s.id)
    return announceProblem(ctx, s, 'offline')
  }
  const m = told.get(ctx) ?? (told.set(ctx, new Map()), told.get(ctx)!)
  const kinds = m.get(s.id) ?? new Set<string>()
  m.set(s.id, kinds)
  if (kinds.has(want.kind)) return
  kinds.add(want.kind)
  announceProblem(ctx, s, want.kind)
}

/** The problem went away: drop the status line. The announcement memory stays until `endProblem`, so a flapping computer does not ring again. */
export function clearNotice(s: Rec): boolean {
  if (!s.notice) return false
  delete s.notice
  return true
}

/** The session ran healthily, ended or was stopped: the next problem is a new one and may be announced. */
export function endProblem(ctx: Ctx, s: Rec): void {
  told.get(ctx)?.delete(s.id)
  clearNotice(s)
}

/** A status line for the debug log only: not a transcript row, not a banner. */
export function sayLog(ctx: Ctx, s: Rec, text: string): void {
  try { ctx.audit.log('claude_code_status', s.agentId, { sessionId: s.id, text: oneLine(text) }) } catch { /* no audit (tests, boot) */ }
}

/** What to tell a Bot that messages a session whose computer is away: a plain answer, not a failure (and no wake). Undefined when it is not waiting on a computer. */
export function waitingWord(ctx: Ctx, s: Rec): string | undefined {
  const cur = sessions(ctx).get(s.id) ?? s
  return cur.notice?.kind === 'offline' ? `"${cur.title}" is waiting for ${cur.notice.machine ?? 'its computer'} to come back online. The message is queued and goes in once it does; do not retry or restart it.` : undefined
}

/** Its computer is back: the next outage is a new one. */
export const outageOver = (ctx: Ctx, s: Rec): void => void outages.get(ctx)?.delete(s.id)
