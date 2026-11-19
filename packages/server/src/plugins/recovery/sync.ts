import type { Ctx } from '../../ctx.js'
import { kvGet } from '../../db.js'
import { config, originOf, sessions } from '../claude-code/store.js'
import { livePid } from '../claude-code/runner.js'
import type { JEntry, Journal } from './journal.js'

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}...` : s)
const chatOf = (ctx: Ctx, id?: string): string | undefined => (id ? ctx.agents.get(id)?.currentSessionId : undefined)

type Seen = Omit<JEntry, 'updatedAt' | 'status'>

/** What is running right now, read from the durable stores (no hooks in core). */
function running(ctx: Ctx): Seen[] {
  const out: Seen[] = []
  const mode = config(ctx).permissions.mode
  for (const s of sessions(ctx).list()) {
    if (!s.live || (s.state !== 'running' && s.state !== 'waiting')) continue
    const worker = originOf(s) === 'agent' && !!s.parent && s.parent.agentId !== 'owner'
    out.push({
      id: `claude-code:${s.id}`, kind: 'claude-code', title: s.title, agentId: s.agentId, chatId: s.parent?.sessionId ?? chatOf(ctx, s.agentId),
      detail: [s.branch, s.cwd].filter(Boolean).join(' · '), startedAt: s.startedAt ?? s.createdAt,
      data: { recId: s.id, ...(s.sdkSessionId ? { sdkSessionId: s.sdkSessionId } : {}), worktree: s.cwd, ...(s.branch ? { branch: s.branch } : {}), promptExcerpt: clip(s.prompt, 500), ...(s.model ? { model: s.model } : {}), permissionMode: mode, ...(s.parent ? { parent: s.parent } : {}), ...(livePid(ctx, s.id) ? { pid: livePid(ctx, s.id) } : {}), ...(worker ? { worker: true } : {}) },
    })
  }
  for (const t of ctx.tasks.list()) {
    if (t.status !== 'running' || t.handle?.startsWith('claude-code:')) continue // those are the claude-code entries
    out.push({ id: `task:${t.id}`, kind: 'task', title: t.title, agentId: t.agentId, chatId: t.sessionId ?? chatOf(ctx, t.agentId), detail: [t.kind, t.cwd].filter(Boolean).join(' · '), startedAt: t.startedAt, data: { taskId: t.id, taskKind: t.kind, ...(t.pid ? { pid: t.pid } : {}), where: t.where ?? 'host' } })
  }
  for (const a of ctx.agents.list()) {
    if (a.kind !== 'bot' || !ctx.loop.hasActiveRun(a.id)) continue
    const f = JSON.parse(kvGet(ctx.db, `inflight:${a.id}`) || 'null') as { session: string; source: string; step?: string } | null
    if (!f) continue
    out.push({ id: `turn:${a.id}`, kind: 'turn', title: `${a.name} was mid-turn`, agentId: a.id, chatId: f.session, startedAt: Date.now(), data: { agentId: a.id, sessionId: f.session, source: f.source, ...(f.step ? { step: f.step } : {}) } })
  }
  for (const r of ctx.scheduler.list()) {
    const quiet = r.trigger.kind !== 'cron' || r.until
    if (!quiet || r.reminder || !r.lastRunAt || (r.lastResult && r.lastResult.at >= r.lastRunAt) || Date.now() - r.lastRunAt > 30 * 60_000) continue
    out.push({ id: `routine:${r.id}@${r.lastRunAt}`, kind: 'routine', title: r.name, agentId: r.agentId, chatId: chatOf(ctx, r.agentId), startedAt: r.lastRunAt, data: { routineId: r.id, runAt: r.lastRunAt } })
  }
  return out
}

/**
 * Fold the live picture into the journal: anything running is `running`; a `running` entry that is gone finished cleanly
 * (a crash is settled by reconcile before this ever runs). Interrupted/dismissed entries only flip back when truly running again.
 */
export function sync(ctx: Ctx, j: Journal, now = Date.now()): void {
  const seen = new Set<string>()
  for (const e of running(ctx)) {
    seen.add(e.id)
    const cur = j.get(e.id)
    // A turn's inflight row outlives a crash; only an active run (what `running` checks) revives it.
    const resumes = e.kind === 'turn' && cur && cur.status !== 'finished' && cur.status !== 'dismissed' ? cur.data.resumes : undefined // A14: survive the crash that re-runs the turn
    j.upsert({ ...e, ...(resumes ? { data: { ...e.data, resumes } } : {}), status: 'running', ...(cur?.interruptedAt ? { interruptedAt: cur.interruptedAt } : {}), startedAt: cur?.status === 'running' ? cur.startedAt : e.startedAt }, now)
  }
  for (const e of j.entries.values()) if (e.status === 'running' && !seen.has(e.id)) j.setStatus(e.id, 'finished', now)
  j.prune(now)
}
