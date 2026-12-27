import { log } from '../../log.js';
import { z } from 'zod'
import type { Agent, Routine, Task } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { routineIntent } from '../../gateapi.js'
import { promiseOf, followUp, plain, type Promised } from './decide.js'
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

/** At most two names, whole, so the text around them always fits the card. */
const names = (rs: Routine[]): string => rs.slice(0, 2).map((r) => `"${r.name.length > 100 ? `${r.name.slice(0, 99)}…` : r.name}"`).join(', ') + (rs.length > 2 ? ` and ${rs.length - 2} more` : '')

/** What the owner already has at the time of a promise. Nothing here compares wording, only the very same line. */
function standing(ctx: Ctx, e: TurnDone, p: Promised) {
  const now = Date.now(), prompt = promptFor(p.line), start = ctx.tx.get(e.messageId)
  // A background task's own check-in is hidden from the owner and goes when the task ends.
  const set = ctx.scheduler.list(e.agentId).filter((r) => r.state === 'active' && !r.paused && !r.internal)
  const fires = (r: Routine, at: number, early = 0) => (ctx.scheduler.nextAfter(r, at - early - 60_000) ?? Infinity) < at + 60_000
  /** Where the line names a time, a card for the same line counts only for that time. */
  const again = (at: number) => Math.abs(at - p.at) < 60_000 || (!p.timed && at > now)
  const cards = ctx.suggestions.list(e.agentId).flatMap((s) => (s.payload.kind === 'routine' && s.payload.at !== undefined && s.payload.prompt === prompt ? [{ id: s.id, status: s.status, title: s.title, at: s.payload.at, routineId: s.result?.routineId }] : []))
  /** The very same line is set: by its words, or by the card it was accepted from, whose text the owner may have changed since. */
  const kept = set.some((r) => (r.prompt === prompt || cards.some((s) => s.routineId === r.id)) && (p.timed ? fires(r, p.at) : ctx.scheduler.nextAfter(r, now) !== undefined))

  // What this very turn set: the owner's own "remind me", which is made before the reply, or the Bot's routine tools.
  const intent = routineIntent(e.messageText, now, ctx.settings.timezone())
  const own = intent?.action === 'create' ? set.filter((r) => r.name === intent.name) : []
  const calls = start && e.tools?.some((t) => t === 'routine_create' || t === 'routine_update') ? ctx.tx.after(e.agentId, start.seq).flatMap(({ body: b }) => (b.kind === 'tool_call' && b.status === 'done' ? [b] : [])) : []
  const made = set.filter((r) => calls.some((c) => c.name === 'routine_create' && c.output?.startsWith(`Created routine ${r.id}.`)))
  const turn = [...own, ...made, ...set.filter((r) => calls.some((c) => c.name === 'routine_update' && (c.input as { id?: unknown }).id === r.id))]
  /** The ones that can be the promise. One with no time ("I'll ping you then") can be any that is new, but a reminder for a set time does not wait for something to land. */
  const holds = p.timed ? turn.filter((r) => fires(r, p.at, p.delay && start ? now - start.createdAt : 0)) : [...own.filter((r) => !p.waits || r.trigger.kind !== 'once'), ...made]

  const there = set.filter((r) => fires(r, p.at))
  const elsewhere = set.filter((r) => !there.includes(r) && (turn.includes(r) || cards.some((s) => s.routineId === r.id || (again(s.at) && fires(r, s.at)))))
  return { now, prompt, again, cards, kept, holds, there, elsewhere }
}

/**
 * Ask first and Auto: a card for every promise. Only the very same line is one made before, and where it names a time, only for that time; so is what this very turn set for it.
 * Nothing is guessed from the wording: an extra card costs a click, a promise taken for an old one is a reminder that never comes.
 */
function ask(ctx: Ctx, agent: Agent, p: Promised, e: TurnDone): void {
  const { now, prompt, again, cards, kept, holds, there, elsewhere } = standing(ctx, e, p), what = titleOf(p.line)
  if (kept) return
  // The owner has read the promise, so the Bot must know when it does not hold, and must not deny one that does.
  const tell = (s: string) => ctx.suggestions.addNotice(agent.id, s)
  if (holds.length) return tell(`Set in that turn: ${names(holds)}. If you promised anything else in that reply, no card or follow-up was made for it.`)
  const stays = there.length ? ` Already set for that time, and it stays: ${names(there)}.` : elsewhere.length ? ` Already set for another time: ${names(elsewhere)}.` : ''

  const asked = cards.find((s) => s.status === 'open' && again(s.at)) ?? cards.find((s) => Math.abs(s.at - p.at) < 60_000)
  if (asked) {
    return tell(asked.status === 'open' ? `Not scheduled yet: ${what}. The owner already has a card to accept or dismiss: ${asked.title}.${stays}`
      : there.length ? `The owner ${asked.status} the card for this: ${what}.${stays} It may be the same thing in the owner's own words, so check before you say whether it is set.`
      : asked.status === 'dismissed' ? `Not scheduled: ${what}. The owner dismissed the card for it, so do not say it is set.${stays}`
      : `Not scheduled: ${what}. The owner accepted a card for it, but nothing is set for that time now (not approved yet, denied, paused, moved or removed). Do not say it is set.${stays}`)
  }
  const hint = there.length ? ` Already set for this time: ${names(there)}.` : elsewhere.length ? ` Already set for another time: ${names(elsewhere)}.` : ''
  const made = offerRoutine(ctx, agent, { name: `Follow up: ${what}`, prompt, cron: '', at: p.at }, `It said it would do this. Nothing is scheduled unless you add it.${hint}${hint ? ' Add this only if it is something else.' : ''}`)
  if (made) for (const s of cards) if (s.status === 'open' && s.at <= now) ctx.suggestions.dismiss(s.id) // the late one it takes over from
  tell((made ? `Not scheduled yet: ${what}. The owner has a card to accept or dismiss.` : `Not scheduled: ${what}. No card was made, because the owner has other follow-ups to answer first. Do not say it is set, and tell the owner if they may be counting on it.`) + stays)
}

/** A promise in a turn that read outside content never becomes a routine or a card: its words may be the page's. The notice quotes nothing, for the same reason. */
function heldBack(ctx: Ctx, p: Promised, e: TurnDone): void {
  const { kept, holds, there } = standing(ctx, e, p)
  if (kept) return
  ctx.suggestions.addNotice(e.agentId, 'You promised a follow-up in a turn that read outside content, so the promise itself made no follow-up and no card. '
    + (holds.length || there.length ? 'Something is set for that time, or was set in that turn: check whether it is the same thing before you say whether it is set.' : 'Do not say it is set, and tell the owner if they may be counting on it.'))
}

function onTurn(ctx: Ctx, e: TurnDone): void {
  if (e.source !== 'user') return
  recordOwnerMessage(ctx)
  const agent = ctx.agents.get(e.agentId)
  if (!agent) return
  const p = promiseOf(e.text, Date.now(), ctx.settings.timezone())
  if (e.sources?.length) {
    if (p) heldBack(ctx, p, e)
    return
  }
  // The Bot's own words are not a yes: they schedule only what routine_create could schedule without asking.
  if (p && ctx.settings.modeFor(agent, 'automation_write') !== 'always-allow') return ask(ctx, agent, p, e)
  if (routineIntent(e.messageText, Date.now(), ctx.settings.timezone())?.action === 'create') return
  if (p) {
    // The Bot scheduled it itself.
    if (!e.tools?.includes('routine_create') && !e.tools?.includes('routine_update')) schedule(ctx, agent.id, p)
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
