import type { Agent, RecoveryItem } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { kvSet } from '../../db.js'
import { log } from '../../log.js'
import { errMsg, HttpError } from '../../util.js'
import { codeBus } from '../claude-code/store.js'
import type { PluginManifest } from '../types.js'
import { Journal, type JEntry } from './journal.js'
import { reconcile } from './reconcile.js'
import { dismissEntry, resumeEntry } from './resume.js'
import { sync } from './sync.js'
import { CtxWeakMap } from '../../rawctx.js'
import * as service from './service.js'

export type AutoResume = 'ask' | 'auto'
const TICK_MS = 5000
const SLEEP_GAP_MS = 2 * 60_000
/** A14: a turn that keeps dying is auto-resumed this many boots, then held for the owner. */
export const MAX_AUTO_RESUMES = 2

interface St { j: Journal; last: number; shown: string; live: boolean; busy: boolean }
const states = new CtxWeakMap<St>()
/** The journal is loaded lazily and never written before boot reconcile has read it (sync only runs from `start`). */
export function stateOf(ctx: Ctx): St {
  let st = states.get(ctx)
  if (!st) {
    const j = new Journal(path.join(ctx.cfg.dataRoot, 'recovery', 'journal.json'))
    j.load()
    states.set(ctx, st = { j, last: Date.now(), shown: '', live: false, busy: false })
  }
  return st
}

const settings = (ctx: Ctx) => ctx.store<{ id: string; autoResume?: AutoResume }>('recovery_settings')
export const autoResumeOf = (ctx: Ctx): AutoResume => (settings(ctx).get('main')?.autoResume === 'ask' ? 'ask' : 'auto') // an install that stored a value keeps it; unset resumes on its own (mayAuto still holds back 'careful')
/** Unattended work needs an autonomy level that lets the Bot decide; 'careful' leaves it for the owner. */
const mayAuto = (ctx: Ctx): boolean => autoResumeOf(ctx) === 'auto' && ctx.settings.get().autonomy !== 'careful'

const toItem = (ctx: Ctx, e: JEntry): RecoveryItem => ({
  id: e.id, kind: e.kind === 'claude-code' && e.data.worker ? 'worker' : e.kind, title: e.title,
  ...(e.agentId ? { agentId: e.agentId, agentName: ctx.agents.get(e.agentId)?.name } : {}), ...(e.chatId ? { chatId: e.chatId } : {}), ...(e.detail ? { detail: e.detail } : {}),
  interruptedAt: e.interruptedAt ?? e.updatedAt, status: e.status,
})
export const itemsOf = (ctx: Ctx): RecoveryItem[] =>
  [...stateOf(ctx).j.entries.values()].filter((e) => e.status === 'interrupted').sort((a, b) => (b.interruptedAt ?? b.updatedAt) - (a.interruptedAt ?? a.updatedAt)).map((e) => toItem(ctx, e))
const body = (ctx: Ctx) => ({ items: itemsOf(ctx), autoResume: autoResumeOf(ctx) })

/** Write the journal if it changed; tell clients when the visible list did. */
export function flush(ctx: Ctx): void {
  const st = stateOf(ctx)
  try { st.j.save() } catch (e) { log.error('recovery', `[recovery] journal write failed: ${errMsg(e)}`) }
  const shown = JSON.stringify(itemsOf(ctx).map((i) => [i.id, i.status]))
  if (shown !== st.shown) { st.shown = shown; ctx.hub.publish('recovery', { changedAt: Date.now() }) }
}

export async function refresh(ctx: Ctx): Promise<void> {
  const st = stateOf(ctx)
  await reconcile(ctx, st.j)
  if (st.live) sync(ctx, st.j)
  flush(ctx)
}

/** A turn is held (asked about) unless the owner chose auto and the autonomy level allows it. */
function holdResume(ctx: Ctx, agent: Agent, info: { source: string }): boolean {
  const { j } = stateOf(ctx)
  const id = `turn:${agent.id}`
  const now = Date.now()
  const cur = j.get(id)
  if (cur?.status === 'dismissed') return true // the owner dismissed it: stay held, say nothing
  const resumes = cur && cur.status !== 'finished' ? Number(cur.data.resumes ?? 0) : 0
  const auto = mayAuto(ctx) && resumes < MAX_AUTO_RESUMES
  j.upsert({
    id, kind: 'turn', title: `${agent.name} was mid-turn`, agentId: agent.id, chatId: agent.currentSessionId, startedAt: cur?.startedAt ?? now,
    status: auto ? 'resumed' : 'interrupted', interruptedAt: cur?.interruptedAt ?? now, data: { agentId: agent.id, sessionId: agent.currentSessionId, source: info.source, resumes: resumes + (auto ? 1 : 0) },
  }, now)
  flush(ctx)
  return !auto
}

/** A dismissed turn must not come back at the next boot: drop the crash marker that would revive it. */
function clearMarker(ctx: Ctx, e?: { kind: string; agentId?: string }): void {
  if (e?.kind === 'turn' && e.agentId) kvSet(ctx.db, `inflight:${e.agentId}`, '')
}

const recovery: PluginManifest = {
  id: 'recovery',
  capabilities: ['gate', 'host_shell'], // host_shell: it resumes coding sessions, and one on a paired computer starts through ctx.bridge
  halt: () => 0, // start() syncs the resume journal; auto-resume checks settings.halted, so Stop all is already respected
  name: 'Crash recovery',
  icon: 'refresh',
  version: '1.0.0',
  description: 'Picks orchestration back up after a crash, quit or sleep',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  alwaysOn: true,
  defaultEnabled: true,
  collections: ['recovery_settings'],
  holdResume,
  migrate: async (ctx) => { await refresh(ctx) },
  booted(ctx) {
    // Auto mode restarts coding sessions/tasks itself. Turns (loop.resume asks holdResume) and routines stay listed: re-running a routine unattended can repeat side effects (sent emails, posts).
    if (!mayAuto(ctx) || ctx.settings.get().halted) return // E19: a restart while Stopped must not restart coding sessions
    const st = stateOf(ctx)
    void (async () => {
      for (const i of itemsOf(ctx)) {
        if (i.kind === 'turn' || i.kind === 'routine' || i.kind === 'task') continue // tasks: tasks.recover already woke the Bot
        try { await resumeEntry(ctx, st.j, i.id) } catch (e) { log.warn('recovery', `[recovery] auto-resume ${i.id}: ${errMsg(e)}`) }
      }
      flush(ctx)
    })()
  },
  start(ctx) {
    const st = stateOf(ctx)
    st.live = true
    const tick = async (): Promise<void> => {
      if (st.busy) return
      st.busy = true
      try {
        const now = Date.now()
        const slept = now - st.last > SLEEP_GAP_MS // the wall clock jumped: the Mac slept
        st.last = now
        if (slept) await reconcile(ctx, st.j)
        sync(ctx, st.j)
        flush(ctx)
      } catch (e) { log.error('recovery', `[recovery] tick failed: ${errMsg(e)}`) } finally { st.busy = false }
    }
    const t = setInterval(() => void tick(), TICK_MS)
    t.unref()
    const onCode = (_id: string, ev: { kind: string }): void => { if (ev.kind === 'status') void tick() }
    codeBus.on('event', onCode)
    return () => (clearInterval(t), codeBus.off('event', onCode), (st.live = false))
  },
  turnDone(ctx) { if (stateOf(ctx).live) { sync(ctx, stateOf(ctx).j); flush(ctx) } },
  routes(app, ctx) {
    const st = () => stateOf(ctx)
    app.get('/api/recovery', (c) => c.json(body(ctx)))
    app.get('/api/recovery/settings', (c) => c.json({ autoResume: autoResumeOf(ctx) }))
    app.put('/api/recovery/settings', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = (await c.req.json().catch(() => ({}))) as { autoResume?: unknown }
      if (b.autoResume !== 'ask' && b.autoResume !== 'auto') throw new HttpError(400, 'autoResume must be "ask" or "auto"')
      settings(ctx).put({ id: 'main', autoResume: b.autoResume })
      return c.json({ autoResume: b.autoResume })
    })
    // P28: the server as a login-start background service (macOS or Linux, off by default).
    app.get('/api/recovery/service', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(service.status(ctx.cfg.dataRoot, ctx.cfg.port)) }) // names the plist path under the owner's home
    app.put('/api/recovery/service', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = (await c.req.json().catch(() => ({}))) as { installed?: unknown }
      if (typeof b.installed !== 'boolean') throw new HttpError(400, 'installed must be true or false')
      ctx.audit.log('server_service', undefined, { installed: b.installed })
      return c.json(b.installed ? service.install(ctx.cfg.dataRoot, ctx.cfg.port) : service.uninstall(ctx.cfg.dataRoot, ctx.cfg.port))
    })
    app.post('/api/recovery/service/restart', (c) => {
      const no = denyNonOwner(c); if (no) return no
      ctx.audit.log('server_service', undefined, { restart: true })
      return c.json(service.restart(ctx.cfg.dataRoot, ctx.cfg.port))
    })
    app.post('/api/recovery/resume-all', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const results: { id: string; ok: boolean; error?: string }[] = []
      for (const i of itemsOf(ctx)) {
        try { await resumeEntry(ctx, st().j, i.id, { resumedBy: 'owner' }); results.push({ id: i.id, ok: true }) } catch (e) { results.push({ id: i.id, ok: false, error: errMsg(e) }) }
      }
      flush(ctx)
      return c.json({ results })
    })
    app.post('/api/recovery/:id/resume', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = (await c.req.json().catch(() => ({}))) as { confirm?: boolean }
      const e = await resumeEntry(ctx, st().j, c.req.param('id'), { confirm: b.confirm === true, resumedBy: 'owner' }).finally(() => flush(ctx))
      return c.json({ ok: true, item: toItem(ctx, e) })
    })
    app.post('/api/recovery/:id/dismiss', (c) => (dismissEntry(st().j, c.req.param('id')), clearMarker(ctx, st().j.get(c.req.param('id'))), flush(ctx), c.json({ ok: true })))
  },
}
export default recovery
