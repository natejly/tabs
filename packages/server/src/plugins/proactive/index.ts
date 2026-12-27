import { log } from '../../log.js';
import { z } from 'zod'
import type { Agent, Routine, Task } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { routineIntent } from '../../gateapi.js'
import { promiseOf, followUp, namedTime, plain } from './decide.js'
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
type Promised = NonNullable<ReturnType<typeof promiseOf>>

/** Act on its own: the follow-up is scheduled, unless something is set for that minute or one of the same name is active. */
function schedule(ctx: Ctx, agentId: string, p: Promised): void {
  const live = ctx.scheduler.list(agentId).filter((r) => r.state === 'active')
  if (live.some((r) => !r.paused && r.trigger.kind === 'once' && Math.abs(r.trigger.at - p.at) < 60_000)) return
  const name = `Follow up: ${p.what}`.slice(0, 80)
  if (live.some((r) => r.name === name)) return
  try {
    const r = ctx.scheduler.create(agentId, { name, prompt: promptFor(p.line), trigger: { kind: 'once', at: p.at } })
    onRoutine(ctx, r)
    ctx.suggestions.addNotice(agentId, `Scheduled a follow-up: ${p.what}.`)
  } catch (err) { log.error('proactive', `[proactive] promise: ${errMsg(err)}`) }
}

/** The promise in a card's title. A long line starts at "I'll": its opening would push out what the promise is about. The card shows the whole line. */
const titleOf = (line: string): string => plain(line.length > 80 ? line.slice(Math.max(0, line.search(/\b(?:i'll|i will)\b/i))) : line)

/**
 * Ask first and Auto: a card for every promise. Only the very same line is one made before, and where it names a time, only for that time.
 * Nothing is guessed from the wording: an extra card costs a click, a promise taken for an old one is a reminder that never comes.
 */
function ask(ctx: Ctx, agent: Agent, p: Promised): void {
  const now = Date.now(), prompt = promptFor(p.line), what = titleOf(p.line)
  const timed = namedTime(p.line, now, ctx.settings.timezone()) !== undefined
  const near = (at: number) => Math.abs(at - p.at) < 60_000
  const again = (at: number) => near(at) || (!timed && at > now)
  const set = ctx.scheduler.list(agent.id).flatMap((r) => (r.state === 'active' && !r.paused && r.trigger.kind === 'once' ? [{ name: r.name, prompt: r.prompt, at: r.trigger.at }] : []))
  if (set.some((r) => r.prompt === prompt && again(r.at))) return

  // The owner has read the promise, so the Bot must know when it does not hold. It reads this in its next turn, and by then the owner may have answered the card, or set it another way.
  const look = 'Look in routine_list before you say it is set or not.'
  const tell = (s: string) => ctx.suggestions.addNotice(agent.id, s)
  const cards = ctx.suggestions.list(agent.id).flatMap((s) => (s.payload.kind === 'routine' && s.payload.at !== undefined && s.payload.prompt === prompt ? [{ id: s.id, status: s.status, title: s.title, at: s.payload.at }] : []))
  const asked = cards.find((s) => s.status === 'open' && again(s.at)) ?? cards.find((s) => near(s.at))
  if (asked) {
    tell(asked.status === 'open' ? `Not scheduled when you said it: ${what}. The owner already had a card to accept or dismiss: ${asked.title}. ${look}`
      : `No new card for this: ${what}. The owner ${asked.status} one for it already, which does not say whether it is set now: they may have changed, moved or removed it. ${look}`)
    return
  }
  const there = set.filter((r) => near(r.at)).map((r) => `"${r.name}"`).join(', ')
  const made = offerRoutine(ctx, agent, { name: `Follow up: ${what}`, prompt, cron: '', at: p.at }, `It said it would do this. Nothing is scheduled unless you add it.${there ? ` Already set for this time: ${there}. Add this only if it is something else.` : ''}`)
  if (made) for (const s of cards) if (s.status === 'open' && s.at <= now) ctx.suggestions.dismiss(s.id) // the late one it takes over from
  tell(`Not scheduled when you said it: ${what}. ${made ? 'The owner got a card to accept or dismiss.' : 'No card was made, because the owner has other follow-ups to answer first. If it is still not set, tell the owner, who may be counting on it.'} ${look}`
    + (there ? ` Already set for that time, and it stays: ${there}.` : ''))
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
    // The Bot scheduled it itself.
    if (e.tools?.includes('routine_create') || e.tools?.includes('routine_update')) return
    // The Bot's own words are not a yes: they schedule only what routine_create could schedule without asking.
    if (ctx.settings.modeFor(agent, 'automation_write') === 'always-allow') schedule(ctx, agent.id, p)
    else ask(ctx, agent, p)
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
