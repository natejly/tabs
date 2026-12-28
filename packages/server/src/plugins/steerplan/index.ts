import { z } from 'zod'
import { loadCheckpoint, saveCheckpoint } from '../../checkpoint.js'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { cancelAllTyped } from '../../gateapi.js'
import { addStep, answerReplan, apply, askReplan, askRevise, captureProposal, dropUnanswered, editStep, forgetStale, latestCard, linkTask, loadSteer, markPause, moveStep, pendingNote, planReminder, removeStep, replanNote, retryStep, saveSteer, settleTask, skipStep, staleCheck, takeRevise, wakeReminder } from './steer.js'

/** Waiting loops by chat: Resume (or Stop, through the signal) lets them go. */
const holds = new Map<string, Set<() => void>>()
const release = (sid: string) => { for (const f of [...(holds.get(sid) ?? [])]) f() }

const chat = z.object({ agentId: z.string().min(1), sessionId: z.string().min(1) })
const known = (ctx: Ctx, agentId: string) => { if (!ctx.agents.get(agentId)) throw new HttpError(404, 'No such Bot') }

/** Steerable plan: the owner skips, edits, retries, adds, removes and reorders steps, asks for a replan, and pauses at a step boundary; the Bot follows. Changes ride the generic `stepBoundary` hook, or the next turn's `notes` when nothing runs. */
const steerplan: PluginManifest = {
  id: 'steerplan',
  name: 'Steerable plan',
  icon: 'list',
  version: '1.0.0',
  description: 'Skip, edit, retry, add, reorder, replan and pause a plan',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  // Stop marks the card stopped and takes every in_progress step back to pending (with the reason), so nothing is left spinning; the Bot resumes at the first unfinished step.
  onInterrupt(ctx, t) {
    forgetStale(t.sessionId)
    const card = latestCard(ctx, t.agentId, t.sessionId)
    if (!card || !card.body.todos.some((x) => x.status === 'pending' || x.status === 'in_progress')) return
    const todos = card.body.todos.map((x) => x.status === 'in_progress' ? { ...x, status: 'pending' as const, reason: 'Stopped before it finished' } : x)
    ctx.tx.update(card.entryId, { todos, stopped: true })
    // The checkpoint too: the boundary that still follows a Stop repaints the card from it, and would put the step back on the spinner.
    const cp = loadCheckpoint(ctx.db, t.agentId)
    if (cp && cp.sessionId === t.sessionId) saveCheckpoint(ctx.db, t.agentId, { ...cp, todos: cp.todos.map((x) => x.status === 'in_progress' ? { ...x, status: 'pending' as const } : x) })
  },
  // "nvm stop all" also closes the open plan: every pending/in_progress step is cancelled on the card and the checkpoint, so no reminder revives it.
  // ponytail: preface (not note: a `note` marks the turn as voice); if the agents plugin also prefaces, its text wins and the model is only told by the card.
  turnRoute(ctx, { agent, req }) {
    if (!cancelAllTyped(req)) return undefined
    const sid = (req as { sessionId?: string }).sessionId ?? agent.currentSessionId
    const card = latestCard(ctx, agent.id, sid)
    const open = (x: { status: string }) => x.status === 'pending' || x.status === 'in_progress'
    if (!card || !card.body.todos.some(open)) return undefined
    const reason = 'Cancelled by the owner'
    ctx.tx.update(card.entryId, { todos: card.body.todos.map((x) => open(x) ? { ...x, status: 'cancelled' as const, reason } : x), stopped: undefined })
    const cp = loadCheckpoint(ctx.db, agent.id)
    if (cp && cp.sessionId === sid) saveCheckpoint(ctx.db, agent.id, { ...cp, todos: cp.todos.map((x) => open(x) ? { ...x, status: 'cancelled' as const, result: reason } : x) })
    return { preface: '<notice>The owner asked to cancel everything, so the open plan steps are already cancelled on the plan card. Do not restart them or call todo_write to reopen them. Confirm briefly.</notice>', tell: true }
  },
  // A worker started under a running step belongs to that step; when it ends the step follows (and the Bot is told, on its wake message).
  taskEvent(ctx, { event, task }) {
    if (event === 'started') return linkTask(ctx, task)
    if (event === 'finished' || event === 'failed') return settleTask(ctx, task, event === 'finished' ? 'done' : 'failed')
  },
  // The owner spoke into a running turn: ask for a plan revision at its next boundary.
  onSteer(ctx, t) { askRevise(ctx, t.agentId, t.sessionId) },
  routes(app, ctx) {
    app.post('/api/steerplan/skip', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ id: z.string().min(1), skip: z.boolean() }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      skipStep(ctx, q.agentId, q.sessionId, q.id, q.skip)
      return c.json({ ok: true })
    })
    app.post('/api/steerplan/edit', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ id: z.string().min(1), text: z.string().max(2000) }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      editStep(ctx, q.agentId, q.sessionId, q.id, q.text)
      return c.json({ ok: true })
    })
    app.post('/api/steerplan/retry', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ id: z.string().min(1), text: z.string().max(2000).optional(), confirm: z.boolean().optional() }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      return c.json({ ok: true, ...(await retryStep(ctx, q.agentId, q.sessionId, q.id, { text: q.text, confirm: q.confirm })) })
    })
    app.post('/api/steerplan/add', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ text: z.string().max(2000), after: z.string().min(1).optional(), chain: z.boolean().optional() }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      return c.json({ ok: true, id: addStep(ctx, q.agentId, q.sessionId, q.text, q.after, q.chain) })
    })
    app.post('/api/steerplan/remove', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ id: z.string().min(1) }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      removeStep(ctx, q.agentId, q.sessionId, q.id)
      return c.json({ ok: true })
    })
    app.post('/api/steerplan/move', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ id: z.string().min(1), dir: z.enum(['up', 'down']) }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      moveStep(ctx, q.agentId, q.sessionId, q.id, q.dir)
      return c.json({ ok: true })
    })
    app.post('/api/steerplan/replan', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ text: z.string().max(2000).optional() }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      await askReplan(ctx, q.agentId, q.sessionId, q.text ?? '')
      return c.json({ ok: true })
    })
    app.post('/api/steerplan/replan/answer', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ accept: z.boolean() }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      answerReplan(ctx, q.agentId, q.sessionId, q.accept)
      return c.json({ ok: true })
    })
    app.post('/api/steerplan/pause', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = chat.extend({ paused: z.boolean() }).parse(await c.req.json().catch(() => ({})))
      known(ctx, q.agentId)
      const st = loadSteer(ctx, q.sessionId)
      if (q.paused) {
        if (!ctx.loop.hasActiveRun(q.agentId)) throw new HttpError(409, 'The Bot is not running, so there is nothing to pause.')
        saveSteer(ctx, q.sessionId, { ...st, paused: true, pausedAt: Date.now() })
        markPause(ctx, q.agentId, q.sessionId, holds.get(q.sessionId)?.size ? 'held' : 'next')
      } else {
        saveSteer(ctx, q.sessionId, { ...st, paused: false, pausedAt: undefined })
        markPause(ctx, q.agentId, q.sessionId, undefined)
        release(q.sessionId)
      }
      return c.json({ ok: true })
    })
  },
  async stepBoundary(ctx, t, { round, signal, since }) {
    const sid = t.mSessionId
    const clear = () => { saveSteer(ctx, sid, { ...loadSteer(ctx, sid), paused: false, pausedAt: undefined }); markPause(ctx, t.tAgentId, t.tSessionId, undefined) }
    captureProposal(ctx, t.agent.id, sid, t.tSessionId) // a replan turn's todo_write becomes a proposal, not the plan
    const notes = apply(ctx, t.agent.id, sid, t.tSessionId) // before holding too: the card must show the owner's choices while the Bot waits
    const st = loadSteer(ctx, sid)
    if (st.paused && (st.pausedAt ?? 0) < since) clear() // asked in a run that is gone
    else if (st.paused) {
      markPause(ctx, t.tAgentId, t.tSessionId, 'held')
      await new Promise<void>((done) => {
        const set = holds.get(sid) ?? holds.set(sid, new Set()).get(sid)!
        const end = () => { set.delete(end); if (!set.size) holds.delete(sid); signal.removeEventListener('abort', end); done() }
        set.add(end)
        if (signal.aborted) return end()
        signal.addEventListener('abort', end, { once: true })
      })
      clear() // resumed or stopped: either way the hold is over
      if (signal.aborted) return
    }
    notes.push(...apply(ctx, t.agent.id, sid, t.tSessionId)) // what changed while it was held
    if (loadSteer(ctx, sid).replan?.status === 'proposed' && latestCard(ctx, t.agent.id, t.tSessionId)?.body.replan) notes.push('<replan-request>The owner will review your new plan. Do not run any step. Reply with one short sentence.</replan-request>')
    const revise = takeRevise(ctx, t.agent.id, t.tSessionId)
    if (revise) notes.push(revise)
    const late = t.mSessionId === t.tSessionId ? staleCheck(ctx, t.agent.id, t.tSessionId, round, since) : undefined // a side turn is told to leave the main turn's work alone
    if (late && !notes.length) notes.push(late) // any other note here already carries the plan
    return notes.length ? { notes } : undefined
  },
  /** The owner's next turn after changes made while nothing ran, and the replan request itself. */
  async notes(ctx, agent, m) {
    if (!m.t || !m.owner) return undefined
    const own = [replanNote(ctx, agent.id, m.t.mSessionId, m.t.tSessionId, m.messageId), pendingNote(ctx, agent.id, m.t.mSessionId, m.t.tSessionId)].filter(Boolean)
    const text = own.length ? own.join('\n') : planReminder(ctx, agent.id, m.t.tSessionId) // an open plan the Bot has not touched since is reminded; the owner's own changes already carry the plan
    return text ? { text } : undefined
  },
  /** The plan as it stands when the Bot reads a background result: it may have finished the plan since the job ended. */
  wakeNotes(ctx, agent, m) {
    const text = (m.text.includes('<plan-update>') ? planReminder : wakeReminder)(ctx, agent.id, m.t.tSessionId) // a worker that ended its own step has said so
    return text ? { text } : undefined
  },
  /** A turn that ended with a pause still pending (no boundary came) must not leave the next one paused. */
  turnEnd: async (ctx, t) => {
    if (t.mSessionId === t.tSessionId) forgetStale(t.tSessionId)
    takeRevise(ctx, t.agent.id, t.tSessionId) // a revise ask that met no boundary is stale by the next turn (its notes carry the plan)
    if (!captureProposal(ctx, t.agent.id, t.mSessionId, t.tSessionId)) dropUnanswered(ctx, t.agent.id, t.mSessionId, t.tSessionId)
    const st = loadSteer(ctx, t.mSessionId)
    if (!st.paused) return
    saveSteer(ctx, t.mSessionId, { ...st, paused: false, pausedAt: undefined })
    markPause(ctx, t.tAgentId, t.tSessionId, undefined)
  },
}
export default steerplan
