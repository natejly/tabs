import { log } from '../../log.js';
import { z } from 'zod'
import type { Agent, Routine, Task } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { routineIntent } from '../../gateapi.js'
import { aboutOf, promiseOf, followUp, namesSubject, restates } from './decide.js'
import type { PluginManifest, TurnDone } from '../types.js'
import { errMsg } from '../../util.js'
import { greet } from './greet.js'
import { openBlock, settleTool } from './checkin.js'
import { cardsToMessage, getConfig, HOURS, dropConflicts, dropRepeatOffers, recordOwnerMessage, runSweep, setConfig, sweepDue } from './sweep.js'

export interface Watch {
  id: string
  agentId: string
  subject: string
  kind: 'job' | 'routine' | 'wait'
  end: string
  intervalMs: number
  nextAt: number
  last?: string
  status: 'active' | 'paused'
}

const watches = (ctx: Ctx) => ctx.store<Watch>('watches')
const JOB_END = 'finishes, fails, or the log stalls'

export function onTask(ctx: Ctx, task: Task): void {
  const id = `job:${task.id}`
  const store = watches(ctx)
  if (task.status !== 'running') {
    if (store.get(id)) store.del(id)
    return
  }
  const cur = store.get(id)
  if (cur) {
    if (task.stalledAt && cur.last !== 'stalled') store.put({ ...cur, last: 'stalled' })
    return
  }
  const intervalMs = (ctx.settings.get().loop.jobStallMin || 10) * 60_000
  store.put({ id, agentId: task.agentId, subject: task.id, kind: 'job', end: JOB_END, intervalMs, nextAt: Date.now() + intervalMs, status: 'active' })
}

export function onRoutine(ctx: Ctx, r: Routine): void {
  const id = `routine:${r.id}`
  const store = watches(ctx)
  if (r.state === 'done') {
    store.del(id)
    return
  }
  const existing = store.get(id)
  if (r.state === 'paused' || r.paused) {
    if (existing && existing.status !== 'paused') store.put({ ...existing, status: 'paused' })
    return
  }
  if (existing) {
    if (existing.status === 'paused') store.put({ ...existing, status: 'active' })
    return
  }
  const wait = !!r.until || r.name.startsWith('Follow up:')
  const intervalMs = r.trigger.kind === 'once' ? Math.max(15 * 60_000, r.trigger.at - Date.now()) : 60 * 60_000
  const end = r.until ? 'stops when the routine reports done' : wait ? 'the follow-up time' : 'pauses or is deleted when you stop it'
  store.put({ id, agentId: r.agentId, subject: r.id, kind: wait ? 'wait' : 'routine', end, intervalMs, nextAt: Date.now() + intervalMs, status: 'active' })
}

/** Bump due watches. An unchanged job or routine stays quiet. A finished subject is deleted. */
export function sweep(ctx: Ctx, now = Date.now()): void {
  const store = watches(ctx)
  for (const w of store.list()) {
    if (w.status !== 'active' || now < w.nextAt) continue
    if (w.kind === 'job') {
      const t = ctx.tasks.get(w.subject)
      if (!t || t.status !== 'running') { store.del(w.id); continue }
      store.put({ ...w, last: t.stalledAt ? 'stalled' : 'running', nextAt: now + w.intervalMs })
      continue
    }
    const r = ctx.scheduler.get(w.subject)
    if (!r || r.state === 'done') { store.del(w.id); continue }
    if (r.paused || r.state === 'paused') { store.put({ ...w, status: 'paused' }); continue }
    store.put({ ...w, last: `${r.state}:${r.lastResult?.outcome ?? ''}`, nextAt: now + w.intervalMs })
  }
}

/** A card in the Bot's chat: nothing is scheduled until the owner accepts it. False when it is a duplicate or at the open limit (do not stack another). */
function offerRoutine(ctx: Ctx, agent: Agent, r: { name: string; prompt: string; cron: string; at?: number }, reason: string): boolean {
  try {
    ctx.suggestions.create(
      { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId },
      { quiet: false, tainted: false, sources: new Set(), source: 'user' },
      { kind: 'routine', ...r },
      reason,
    )
    return true
  } catch { return false }
}

const promptFor = (line: string): string => `You told the owner: "${line}" That time is now, so do it. If it was a reminder, send it. If it was a check, look now and tell the owner only if it changed, you need a decision, or you are blocked. Otherwise reply NO_REPLY.`
/** What a card or a routine is about, uncut: a follow-up's name is cut short, so its promise is read from `promptFor`; a plain reminder has its words in `reminder`. */
function wordsOf(r: { name: string; prompt: string; reminder?: string }): string {
  const line = /^You told the owner: "(.*)" That time is now/.exec(r.prompt)?.[1]
  return line ? aboutOf(line) : `${r.name} ${r.prompt} ${r.reminder ?? ''}`
}

function onTurn(ctx: Ctx, e: TurnDone): void {
  if (e.source !== 'user') return
  recordOwnerMessage(ctx)
  if (e.sources?.length) return // a promise in a tainted turn must never become a standing routine
  const agent = ctx.agents.get(e.agentId)
  if (!agent) return
  if (routineIntent(e.messageText, Date.now(), ctx.settings.timezone())?.action === 'create') return
  const p = promiseOf(e.text, Date.now(), ctx.settings.timezone())
  if (p) {
    // The Bot scheduled it itself, or is restating a reminder that is already set.
    if (e.tools?.includes('routine_create') || e.tools?.includes('routine_update')) return
    const name = `Follow up: ${p.what}`.slice(0, 80)
    // The Bot's own words are not a yes: they schedule only what routine_create could schedule without asking.
    const asks = ctx.settings.modeFor(agent, 'automation_write') !== 'always-allow'
    const near = (at: number) => Math.abs(at - p.at) < 60_000
    const now = Date.now()
    // "I'll remind you tomorrow at 9am" does not say what about: taken as the one already there, and the Bot hears which that is.
    const unsure = (words: string) => (namesSubject(p.about) && restates(p.about, words) ? '' : ' If you meant something else, that is not scheduled.')
    // "Tomorrow" is always 9 AM, so the time alone does not make two promises one. Where the owner answers a card, one about something else gets its own: an extra card costs a click.
    const atThatTime = ctx.scheduler.list(e.agentId).filter((r) => r.state === 'active' && !r.paused && r.trigger.kind === 'once' && near(r.trigger.at))
    const set = atThatTime.find((r) => !asks || r.name === name || restates(p.about, wordsOf(r)))
    if (set) {
      if (asks && unsure(wordsOf(set))) ctx.suggestions.addNotice(e.agentId, `Nothing new was scheduled: "${set.name}" is already set for that time.${unsure(wordsOf(set))}`)
      return
    }
    const twin = ctx.scheduler.list(e.agentId).find((r) => r.name === name && r.state === 'active')
    if (twin && asks) ctx.suggestions.addNotice(e.agentId, `Nothing new was scheduled: "${twin.name}" is already set, for another time.`)
    if (!twin) {
      const prompt = promptFor(p.line)
      if (asks) {
        const timed = ctx.suggestions.list(e.agentId).flatMap((s) => (s.payload.kind === 'routine' && s.payload.at !== undefined ? [{ id: s.id, status: s.status, title: s.title, name: s.payload.name, words: wordsOf(s.payload), at: s.payload.at }] : []))
        const same = timed.filter((s) => s.status === 'open' && s.name === name)
        // A card whose time has passed can no longer be accepted, so it is not an answer to this promise: names repeat ("what you are waiting on").
        const cards = [...timed.filter((s) => near(s.at) && (s.name === name || restates(p.about, s.words))), ...same.filter((s) => s.at > now)]
        const asked = cards.find((s) => s.status === 'open') ?? cards[0]
        const made = !asked && offerRoutine(ctx, agent, { name, prompt, cron: '', at: p.at }, 'It said it would do this. Nothing is scheduled unless you add it.')
        if (made) for (const s of same) ctx.suggestions.dismiss(s.id) // the late one it takes over from
        // The owner has read the promise, so the Bot must know when it does not hold.
        const stays = atThatTime[0] ? ` "${atThatTime[0].name}" is already set for that time and stays.` : '', hint = asked ? unsure(asked.words) : ''
        ctx.suggestions.addNotice(e.agentId, made ? `Not scheduled yet: ${p.what}. The owner has a card to accept or dismiss.${stays}`
          : asked?.status === 'open' ? `Not scheduled yet: ${p.what}. The owner already has a card to accept or dismiss: ${asked.title}.${hint}`
          : asked?.status === 'dismissed' ? `Not scheduled: ${p.what}. The owner dismissed the card for it (${asked.title}), so do not say it is set.${hint}`
          : asked ? `Not scheduled: ${p.what}. The owner accepted a card for it, but nothing is set for that time now (not approved yet, denied or removed). Do not say it is set.${hint}`
          : `Not scheduled: ${p.what}. No card was made, because the owner has other follow-ups to answer first. Do not say it is set, and tell the owner if they may be counting on it.${stays}`)
        return
      }
      try {
        const r = ctx.scheduler.create(e.agentId, {
          name,
          prompt,
          trigger: { kind: 'once', at: p.at },
        })
        onRoutine(ctx, r)
        ctx.suggestions.addNotice(e.agentId, `Scheduled a follow-up: ${p.what}.`)
      } catch (err) { log.error('proactive', `[proactive] promise: ${errMsg(err)}`) }
    }
    return
  }
  const offer = followUp(e.messageText, e.text, e.tools)
  if (offer) offerRoutine(ctx, agent, { name: offer.name, prompt: offer.prompt, cron: offer.cron }, offer.reason)
}

const cfgSchema = z.object({ enabled: z.boolean(), everyHours: z.number().refine((n) => HOURS.includes(n), 'Pick 1, 2, 3, 4, 6 or 12'), idleCheckin: z.boolean() })

const proactive: PluginManifest = {
  id: 'proactive',
  halt: () => 0, // start() reacts to task/routine events and sweeps; sweep()/runSweep() already return early while settings.halted
  name: 'Proactive',
  icon: 'bell',
  version: '1.0.0',
  description: 'Watches jobs and routines, and messages you when something in your mail, calendar or tasks needs you',
  tools: [settleTool],
  hot: ['checkin_settle'], // shown only while a check-in is open (ToolDef.when)
  outbound: [],
  hidden: true,
  alwaysOn: true, // the settle tool and the open-check-ins block reach the main Bot whatever its plugin list
  ambient: true,
  contextOrder: 100, // volatile: after the stable blocks
  context: (ctx, agent) => openBlock(ctx, agent),
  suggestable: false,
  defaultEnabled: false,
  collections: ['watches', 'nudges', 'proactive_config'],
  // Check-ins are chat messages now: this closes any card left from before (the Inbox retracts what a plugin does not return).
  inbox: { reconcile: () => [] },
  routes: (app, ctx) => {
    app.get('/api/proactive/config', (c) => c.json(getConfig(ctx)))
    app.put('/api/proactive/config', async (c) => {
      const b = cfgSchema.parse(await c.req.json().catch(() => ({})))
      setConfig(ctx, b)
      return c.json(b)
    })
    app.post('/api/proactive/sweep', async (c) => c.json({ published: await runSweep(ctx) }))
  },
  turnDone: onTurn,
  // A new Bot says hi in its own chat; fire and forget (the hook is not awaited by the request).
  onAgentCreate: (ctx, a) => greet(ctx, a),
  onOnboardingComplete: (ctx) => { const main = ctx.agents.list().find((a) => a.isMain); return main ? greet(ctx, main, true) : undefined },
  migrate: (ctx) => { dropRepeatOffers(ctx); cardsToMessage(ctx) },
  start(ctx) {
    dropConflicts(ctx)
    for (const t of ctx.tasks.list()) if (t.status === 'running') onTask(ctx, t)
    for (const r of ctx.scheduler.list()) if (r.state === 'active' && !r.internal) onRoutine(ctx, r)
    const off = ctx.hub.subscribe((ch, p) => {
      if (ch === 'task') onTask(ctx, p as Task)
      else if (ch === 'routine') onRoutine(ctx, p as Routine)
    })
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return off
    const timer = setInterval(() => {
      try { sweep(ctx) } catch (e) { log.error('proactive', `[proactive] ${errMsg(e)}`) }
      if (sweepDue(ctx, Date.now())) runSweep(ctx).catch((e) => log.error('proactive', `[proactive] sweep: ${errMsg(e)}`))
    }, 60_000)
    timer.unref()
    return () => { off(); clearInterval(timer) }
  },
}
export default proactive
