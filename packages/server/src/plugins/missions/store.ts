import type { Crew, Mission, MissionEvent, MissionEventKind, MissionStep, MissionView } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { sessions as codeSessions } from '../claude-code/store.js'
import { push as pushThreads, store as threadStore } from '../botthreads/threads.js'

export const missions = (ctx: Ctx) => ctx.store<Mission>('missions')
export const crewOf = (ctx: Ctx, m: Mission): Crew | undefined => ctx.store<Crew>('crews').get(m.crewId)
export const isActive = (m: Mission): boolean => m.status !== 'done' && m.status !== 'stopped'
export const getMission = (ctx: Ctx, id: string): Mission => missions(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such mission') })()
/** The thread a model session belongs to (side turns are `<thread>~p..`). */
export const baseSession = (sid: string): string => sid.split('~')[0]!

/** Timeline row. Ids sort by time inside one mission. */
export function note(ctx: Ctx, m: Mission, kind: MissionEventKind, text: string, stepId?: string): void {
  const at = Date.now()
  ctx.store<MissionEvent>('mission_events').put({ id: `${m.id}.${String(at).padStart(14, '0')}.${uid().slice(0, 6)}`, missionId: m.id, at, kind, ...(stepId ? { stepId } : {}), text })
}
const eventsOf = (ctx: Ctx, id: string): MissionEvent[] =>
  (ctx.db.prepare('SELECT data FROM mission_events WHERE substr(id,1,?)=? ORDER BY rowid DESC LIMIT 100').all(id.length + 1, `${id}.`) as { data: string }[]).map((r) => JSON.parse(r.data) as MissionEvent).reverse()

/** Sessions whose usage counts as the mission's: every step thread and the lead's. */
export const sessionsOf = (m: Mission): string[] => [...new Set([m.leadThreadId, ...m.plan.flatMap((s) => (s.sessionId ? [s.sessionId] : []))])]
/** Coding sessions a mission thread started (`parent.sessionId` is the thread): their usage rows carry the coding session's own id. */
export const codingOf = (ctx: Ctx, sid: string) => codeSessions(ctx).list().filter((c) => c.parent?.sessionId && baseSession(c.parent.sessionId) === sid)
/** Workers (`task`, run_in_background) a mission thread started: a task row keeps its parent chat in `sessionId` and its own session is `sub:<worker id>`. */
export const workersOf = (ctx: Ctx, sid: string): { taskId: string; session: string; running: boolean }[] =>
  ctx.tasks.list().filter((t) => t.kind === 'subagent' && t.sessionId && baseSession(t.sessionId) === sid).map((t) => ({ taskId: t.id, session: `sub:${t.worker ?? t.id}`, running: t.status === 'running' }))
function spend(ctx: Ctx, m: Mission): { total: number; today: number } {
  const day = ctx.usage.today()
  let total = 0, today = 0
  const q = ctx.db.prepare("SELECT COALESCE(SUM(usd),0) AS t, COALESCE(SUM(CASE WHEN day=? THEN usd ELSE 0 END),0) AS d FROM usage_calls WHERE session_id=? OR substr(session_id,1,?)=?")
  for (const sid of [...new Set(sessionsOf(m).flatMap((x) => [x, ...workersOf(ctx, x).map((w) => w.session), ...codingOf(ctx, x).map((c) => c.id)]))]) {
    const r = q.get(day, sid, sid.length + 1, `${sid}~`) as { t: number; d: number }
    total += r.t
    today += r.d
  }
  return { total, today }
}

export function viewOf(ctx: Ctx, m: Mission): MissionView & { budget: { totalUsd: 0; dailyUsd: 0 } } {
  const s = spend(ctx, m)
  return { ...m, budget: { totalUsd: 0, dailyUsd: 0 }, spentUsd: s.total, spentTodayUsd: s.today, events: eventsOf(ctx, m.id) } // budget: an app from before spending limits were removed reads it and breaks without it
}
/** Persist and tell every client (hub topic `missions`). */
export function save(ctx: Ctx, m: Mission): Mission {
  missions(ctx).put(m)
  ctx.hub.publish('missions', viewOf(ctx, m))
  return m
}

/** A side thread of the Bot, shown as a tab. The Bot's open chat is left alone. */
export function createThread(ctx: Ctx, agentId: string, title: string): string {
  const id = uid(), at = Date.now()
  threadStore(ctx).put({ id, agentId, title: title.slice(0, 80), createdAt: at, lastActivityAt: at })
  pushThreads(ctx, agentId)
  return id
}
export const threadExists = (ctx: Ctx, id: string | undefined): boolean => !!id && !!threadStore(ctx).get(id)

/** Is a turn running or queued in this thread right now? */
export function live(ctx: Ctx, agentId: string, sid: string): boolean {
  const l = ctx.loop.chatLoad(agentId)
  return l.running.some((s) => baseSession(s) === sid) || l.queued.some((s) => baseSession(s) === sid)
}

/** Does this thread still hold what the mission itself asked there (`who`: a step's id, or 'lead')? It can be live for another reason: an owner message that waited for the restart. */
export const asked = (ctx: Ctx, m: Mission, sid: string, who: string): boolean => ctx.loop.messagesIn(sid).some((id) => id.startsWith(`mission|${m.id}|${who}|`))

/** A background worker or coding session started from this thread is still running: its result will wake the thread, so a turn that ended before it is not a step that ended without a call. One being stopped sends no result. */
export const hasWork = (ctx: Ctx, sid: string): boolean => ctx.tasks.list().some((t) => t.status === 'running' && !t.stoppingAt && t.sessionId && baseSession(t.sessionId) === sid)

export const stepOfSession = (m: Mission, sid: string): MissionStep | undefined => m.plan.find((s) => s.sessionId === baseSession(sid))
/** The active mission a model session belongs to (a step thread or the lead's), with which. */
export function missionOfSession(ctx: Ctx, sid: string): { m: Mission; step?: MissionStep; lead: boolean } | undefined {
  const b = baseSession(sid)
  for (const m of missions(ctx).list()) {
    const step = stepOfSession(m, b)
    if (step) return { m, step, lead: false }
    if (m.leadThreadId === b) return { m, lead: true }
  }
  return undefined
}
