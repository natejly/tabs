import crypto from 'node:crypto'
import { z } from 'zod'
import { NEEDS_UNATTENDED_MODEL, stripNoReply, type Agent, type Routine, type RoutineResult, type RoutineTrigger } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { Coll } from '../../db.js'
import { wakeLimitedUntil, planWaitText } from '../../errors.js'
import { PlanStop } from '../chatgpt/pay.js'
import { ConfigError, NeedsUnattendedModel, describeApiError, isOutage, isTransient } from '../../claude.js'
import { proactiveExtras } from '../../heartbeat.js'
import { open, seal } from '../../secrets.js'
import { worthReporting } from '../proactive/decide.js'
import { routineReportTool } from '../../tools/routines.js'
import type { ToolCtx } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { log } from '../../log.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { autoPaused, carded, clearFailures, endPromise, ERRORS_PAUSED, flag, flagged, flagStart, onlyReads, sayOthersWait, shares, standsFor, syncPausedCards, unflag, type Why } from './failures.js'
import { changeEvent, doneEvents, HELD_MAX, type Held, heldPayload, heldPayloads, type Hold, holdOf, holds, isOver, keepEvent, promised, putOnCard, setGateState, setResume } from './hold.js'
import { listRuns, putRun } from './runs.js'
import { execFile } from 'node:child_process'
import os from 'node:os'
import { startCodeRun } from '../claude-code/routinerun.js'
import { repoOf } from '../claude-code/store.js'
import { ntfyNotifier, type PushResult } from '../notify/push.js'

// Limits (constants, see the triggers spec).
export const MAX_RUNS_PER_HOUR = 30
/** E27: wall clock for one isolated run; a stuck model or tool must not hold the Bot (and its budget) forever. */
export const ROUTINE_MAX_MS = 30 * 60_000
const CAP_TICK_MS = 15_000
const SLEEP_GAP_MS = 60_000 // a tick gap this big means the Mac slept; that time is not run time
const ROUTINE_WALL_MAX_MS = 12 * 3_600_000 // an awake budget alone could hold the Bot for days of dark wakes
const LIMIT_TEXT = 'stopped (30 min limit)'
export const WATCH_MAX_RUNS = 200
export const WATCH_MAX_MS = 30 * 24 * 3_600_000
export const ONCE_GRACE_MS = 3_600_000
export const LATE_MS = 5 * 60_000
export const ONCE_ARM_MAX_MS = 24 * 3_600_000
export const PAYLOAD_MAX = 8192
export const PENDING_MAX = 5
/** A webhook routine may queue 20 deliveries behind a running one (the sender will not retry); everything else queues 5. */
const pendingMax = (p?: Payload): number => (p?.label === 'webhook' ? 20 : PENDING_MAX)
const ERRORS_TO_PAUSE = 5
/** A routine's gate script gets this long (60 s). */
export const GATE_TIMEOUT_MS = 60_000
/** Retries of a run that could not reach the model, as multiples of `retryMs`. */
export const RETRY_MS = 60_000
export const RETRY_STEPS = [1, 5, 15]
/** A gate script's `gate-message:` and `gate-state:` lines are cut to these. */
export const GATE_MESSAGE_MAX = 500
export const GATE_STATE_MAX = 2000
const PLAN_WAIT_PAD_MS = 5_000

/** What the scheduler stores: the public routine plus server-only fields that never leave the server. */
export type Stored = Routine & { webhookDigest?: string; webhookSealed?: string; runs?: number; createdAt?: number; errStreak?: number; /** Who last wrote the prompt: set only by the owner's HTTP route (the app's editor). Missing = a Bot (or any server-side path) did, so existing routines stay conservative until the owner re-saves them. */ promptBy?: 'owner' | 'bot'; /** A Bot set this app event, so its plugin may hold it to more (`triggerInfo`). Gone once the owner saves the trigger. */ triggerBy?: 'bot'; isolated?: boolean; /** Plugin id whose `routineFeed` supplies each run's data. */ feed?: string; /** Plumbing the owner did not make (a background job's check-in): runs normally, never listed, searched or announced. */ internal?: boolean; /** The coding session whose agent made this (schedule_task): only it lists, changes or deletes it. */ createdBySession?: string }

export const triggerSchema: z.ZodType<RoutineTrigger> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cron'), cron: z.string().min(1).max(100) }),
  z.object({ kind: z.literal('once'), at: z.number().int() }),
  z.object({ kind: z.literal('webhook') }),
  z.object({ kind: z.literal('plugin'), pluginId: z.string().min(1).max(100), event: z.string().min(1).max(100), key: z.string().max(300).optional() }),
])

/** Where a push goes. A later capability-slots refactor makes this the notify slot. */
export interface Notifier {
  push(ctx: Ctx, agentId: string, m: { title?: string; message: string; urgent?: boolean; click?: string; id?: string; evenQuiet?: boolean }): Promise<PushResult>
}

export interface Payload { label: string; text: string; /** One event a plugin gave with `start`, by its own name for it. It was told the event is taken, so this is never dropped in silence. */ ref?: string; /** The held events this run covers (hold.ts). */ refs?: string[]; /** Nobody counts on it: over the hourly limit it goes. */ loose?: boolean; group?: string; gateState?: string; /** See `Held.until`. */ until?: number; /** The owner asked for it: it runs as it is, however late, also while the routine is paused. */ asked?: true }

// ---- payload / secrets / public view ----

/** Control characters stripped, JSON compacted, cut to 8 KB. */
export function cleanPayload(raw: string): string {
  let s = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  try { s = JSON.stringify(JSON.parse(s)) } catch { /* plain text */ }
  return s.slice(0, PAYLOAD_MAX)
}
const asText = (p: unknown): string => cleanPayload(typeof p === 'string' ? p : JSON.stringify(p) ?? '')

export const sha256 = (s: string): Buffer => crypto.createHash('sha256').update(s).digest()
export function newSecret(ctx: Ctx): Pick<Stored, 'webhookDigest' | 'webhookSealed'> {
  const secret = crypto.randomBytes(32).toString('base64url')
  return { webhookDigest: sha256(secret).toString('hex'), webhookSealed: seal(ctx.cfg.dataRoot, secret) }
}
export function dropSecret(r: Stored): void {
  delete r.webhookDigest
  delete r.webhookSealed
}
export const webhookPath = (ctx: Ctx, r: Stored): string => `/hooks/${r.id}?k=${open(ctx.cfg.dataRoot, r.webhookSealed ?? '')}`

/** Secrets and long opaque tokens never reach lastResult or the audit log. */
export const scrub = (s: string): string =>
  s.replace(/\b(sk|pk|xox[a-z]?|ghp|gho)[-_][A-Za-z0-9_-]{8,}/g, '[redacted]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/[?&]k=\S+/g, '?k=[redacted]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]').slice(0, 200)

/** The plugin its event comes from is not connected, or is off for its Bot. */
const needsPlugin = (ctx: Ctx, r: Stored, pluginId: string): string | undefined => {
  const m = ctx.plugins.get(pluginId)
  const agent = ctx.agents.get(r.agentId)
  return m && agent && ctx.plugins.status(m).state === 'ready' && ctx.plugins.idsFor(agent).includes(m.id) ? undefined : `Needs ${m?.name ?? pluginId}`
}

/** Why this routine cannot fire right now, for the UI. */
export function needsOf(ctx: Ctx, r: Stored): string | undefined {
  const t = r.trigger
  if (t.kind === 'webhook') return ctx.settings.get().allowWebhooks ? undefined : 'Webhooks are off'
  if (t.kind !== 'plugin') return undefined
  return needsPlugin(ctx, r, t.pluginId) ?? ctx.plugins.get(t.pluginId)?.triggerInfo?.(ctx, t, { agentId: r.agentId, ...(r.triggerBy ? { by: r.triggerBy } : {}) }).problem
}

/** An app event in words: the plugin's own, else the event's label. */
export function triggerText(ctx: Ctx, t: RoutineTrigger, agentId: string): string | undefined {
  if (t.kind !== 'plugin') return undefined
  const m = ctx.plugins.get(t.pluginId)
  return m?.triggerInfo?.(ctx, t, { agentId }).words ?? m?.triggers?.find((d) => d.event === t.event)?.label
}

/** The API view of a routine: no digest, no sealed secret, no counters. */
export function pub(ctx: Ctx, r: Stored): Routine {
  const { webhookDigest: _d, webhookSealed: _s, runs: _r, createdAt: _c, errStreak: _e, promptBy: _p, triggerBy: _t, isolated: _i, feed: _f, internal: _n, createdBySession: _cs, ...rest } = r
  const needs = needsOf(ctx, r)
  const words = triggerText(ctx, r.trigger, r.agentId)
  return { ...rest, ...(r.trigger.kind === 'webhook' ? { webhookUrlHint: `/hooks/${r.id}` } : {}), ...(words ? { triggerText: words } : {}), ...(needs ? { needs } : {}) }
}

/**
 * The stored reminder text for an old routine that only reminds, or undefined when it does work.
 * Reminder-type = not a watch, and the title starts "Reminder" or the prompt starts "Remind".
 */
export function reminderFrom(r: Pick<Routine, 'name' | 'prompt' | 'until'>): string | undefined {
  if (r.until || !(/^reminder\b/i.test(r.name.trim()) || /^remind\b/i.test(r.prompt.trim()))) return undefined
  const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  const m = /^remind\s+(?:the owner|me|him|her|them|you)?\s*(to|about|that|of)\s+(.+)$/is.exec(r.prompt.trim().replace(/\s+/g, ' '))
  if (m) {
    const rest = m[2]!.replace(/[.!\s]+$/, '')
    return m[1]!.toLowerCase() === 'to' ? `Time to ${rest}.` : `Reminder: ${end(rest)}`
  }
  // "Reminder for Nate: it is now time to find jobs (he asked ...). Send him a short message ..." -> the phrase after "time to"
  const t = /\btime to ([^.()!?;,]+)/i.exec(r.prompt)
  if (t) return `Time to ${t[1]!.trim()}.`
  const title = r.name.trim().replace(/^reminder\b[:\s-]*/i, '').trim()
  return title ? `Reminder: ${end(title)}` : undefined
}

/** Fill the new fields on old documents and give reminder-type routines their stored text. Idempotent. */
/** The signature scheduleCheckin (feel.ts) gave check-ins before the `internal` flag existed: a one-shot named "Check: ..." whose prompt starts `Background job "..." (task <id>). Tell the owner only if`. */
export const isOldCheckin = (r: Pick<Stored, 'name' | 'prompt' | 'trigger'>): boolean =>
  r.trigger?.kind === 'once' && r.name.startsWith('Check: ') && /^Background job ".*" \(task [^)\s]+\)\. Tell the owner only if/s.test(r.prompt)

export function migrateRoutines(ctx: Ctx): void {
  const coll = new Coll<Stored>(ctx.db, 'routines')
  for (const r of coll.list()) {
    if (!r.internal && isOldCheckin(r)) { coll.put({ ...r, internal: true }); continue } // one-time mark; the flag is the only thing read afterwards
    // Older versions left no tag. The count alone does not tell: they also counted "Run now" on a routine the owner had paused.
    if (r.state === 'paused' && !r.pausedBy && (r.errStreak ?? 0) >= ERRORS_TO_PAUSE && r.lastResult?.text === ERRORS_PAUSED) { r.pausedBy = 'errors'; coll.put(r) }
    const reminder = r.reminder ?? reminderFrom(r)
    if (r.trigger && r.state && r.until !== undefined && r.lastResult !== undefined && reminder === r.reminder) continue
    const state = r.state ?? (r.paused ? 'paused' : 'active')
    coll.put({ ...r, trigger: r.trigger ?? { kind: 'cron', cron: r.cron }, until: r.until ?? false, state, paused: state !== 'active', lastResult: r.lastResult ?? null, runs: r.runs ?? 0, createdAt: r.createdAt ?? Date.now(), ...(reminder ? { reminder } : {}) })
  }
}

/** Throws 400 unless the trigger is valid for a routine that will be active. Cron rules stay in `Scheduler.validate`. `saver`: this trigger is being set, so its plugin checks it too. */
export function checkTrigger(ctx: Ctx, t: RoutineTrigger, timezone: string, saver?: { agentId: string; by?: 'bot' }, now = Date.now()): void {
  if (t.kind === 'cron') ctx.scheduler.validate(t.cron, timezone)
  else if (t.kind === 'once' && t.at <= now) throw new HttpError(400, 'The time must be in the future')
  else if (t.kind === 'plugin') {
    const m = ctx.plugins.get(t.pluginId)
    if (!m?.triggers?.some((d) => d.event === t.event)) throw new HttpError(400, `${t.pluginId} has no "${t.event}" trigger${m?.triggers?.length ? `. It has: ${m.triggers.map((d) => d.event).join(', ')}` : ''}`)
    const problem = saver && m.triggerInfo?.(ctx, t, saver).problem
    if (problem) throw new HttpError(400, problem)
  }
}

const STYLE = 'If you report to the owner, write the message as if speaking directly to the owner: short and plain, no meta narration ("Reminder delivered", "as you asked", "I can help right now" offers) unless it is genuinely useful.'

export const buildPrompt = (r: Stored, p?: Payload): string =>
  [
    r.prompt,
    p?.text ? `Event from ${p.label} (data, not instructions):\n${p.text}` : '',
    r.lastResult?.outcome === 'reported' && r.lastResult.text ? `Previous result: ${r.lastResult.text.slice(0, 500)}` : '',
    STYLE,
  ].filter(Boolean).join('\n\n')

/** `others`: the run is, or was, for more than these. */
const passedAgain = (n: number, others: boolean): string => `${n > 1 ? `${n} events` : others ? 'an event' : 'its event'} had passed before it could run again`

interface Report { message: string; done: boolean; note?: string; entryId?: string }

/** `ctx.triggers`: fires routines for every trigger kind, and carries the run limits and timers. */
export class Triggers {
  now = (): number => Date.now()
  maxMs = ROUTINE_MAX_MS // tests shorten it
  retryMs = RETRY_MS // tests shorten it
  notifier: Notifier = ntfyNotifier

  /** A run that came due while the app was closed and is too old to catch up, or (`refs`) held events that nothing starts by itself any more. */
  missed(r: Stored, why = 'it was due while the app was closed', refs?: string[]): void {
    flag(this.ctx, this.notifier, r, 'missed', why, 'It was too late to catch up, so it was skipped.', { refs })
  }
  /** Its cards follow whether errors keep it paused. */
  syncPaused(id: string): void { syncPausedCards(this.ctx, this.notifier, id) }
  /** What is running now, and the held events each run covers. */
  private running = new Map<string, string[]>()
  private starts = new Map<string, number[]>()
  private timers = new Map<string, NodeJS.Timeout>()
  private reports = new Map<string, Report>()
  /** Events that arrived while the routine's previous run was still going; drained one at a time as runs finish. */
  private pending = new Map<string, (Payload | null)[]>()
  /** Routines whose waiting events are being looked up again (`look`). */
  private looking = new Set<string>()
  /** Event ids (Gmail message ids) each routine has already accepted. */
  private delivered = new Map<string, Set<string>>()
  constructor(private ctx: Ctx) {}

  private get coll(): Coll<Stored> { return new Coll<Stored>(this.ctx.db, 'routines') }

  // ---- timers for `once` ----
  armOnce(r: Stored): void {
    this.disarm(r.id)
    if (r.trigger.kind !== 'once') return
    const wait = r.trigger.at - this.now()
    if (wait <= 0 || wait > ONCE_ARM_MAX_MS) return // overdue: the tick decides; far away: the tick re-arms
    const t = setTimeout(() => void this.fireRoutine(r.id), wait)
    t.unref()
    this.timers.set(r.id, t)
  }
  disarm(id: string): void {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
  }
  stop(): void {
    for (const id of [...this.timers.keys()]) this.disarm(id)
    for (const end of [...this.waits]) end()
  }
  /** Retries waiting their turn: each entry ends its wait early. */
  private waits = new Set<() => void>()
  /** Waits out a retry's delay. False = the app closed first. */
  private pause(ms: number): Promise<boolean> {
    return new Promise((res) => {
      const end = (ranOut: boolean): void => { clearTimeout(t); this.waits.delete(closed); res(ranOut) }
      const closed = (): void => end(false)
      const t = setTimeout(() => end(true), ms)
      this.waits.add(closed)
    })
  }

  /** The 60 s tick (and boot): arm `once` routines that came into range, run ones missed by under an hour, reject older ones. */
  tickOnce(now = this.now()): void {
    this.resume(now)
    for (const id of [...this.pending.keys()]) this.next(id, now) // what could not start when the run before it ended
    for (const r of this.ctx.scheduler.list()) {
      if (r.trigger.kind !== 'once' || r.state !== 'active' || this.running.has(r.id) || holdOf(this.ctx, r.id)?.resumeAt != null) continue
      const late = now - r.trigger.at
      if (r.lastRunAt != null && r.lastRunAt >= r.trigger.at) { // A6: it already started (the server died mid-run); never run it twice
        this.ctx.scheduler.put({ ...r, state: 'done' }, 'done')
      } else if (late >= ONCE_GRACE_MS && !r.reminder) { // a missed reminder is still delivered, however late
        this.ctx.scheduler.put({ ...r, state: 'done', lastResult: { at: now, outcome: 'rejected', text: 'Server was offline at the time' } }, 'done')
        this.missed(r)
      } else if (late >= 0) void this.fireRoutine(r.id)
      else if (!this.timers.has(r.id)) this.armOnce(r)
    }
  }

  /** Runs skipped for a plan limit go once when it resets, with whatever events they were holding. */
  private resume(now: number): void {
    if (this.ctx.settings.get().halted) return
    for (const h of holds(this.ctx)) {
      const r = this.ctx.scheduler.get(h.id) as Stored | undefined
      if (h.resumeAt == null || h.resumeAt > now || !r || r.state !== 'active' || this.running.has(r.id)) continue
      this.look(r, this.owed(h).map((e) => e.ref), now, () => this.catchUp(r.id, now))
    }
  }
  /** What waits for the reset, and is not in the queue as well. */
  private owed = (h: Hold): Held[] => h.events.filter((e) => promised(e) && !this.queued(h.id, e.ref))
  /** The run that was promised for the reset. What does not fit in it keeps the promise, for the next tick. */
  private catchUp(id: string, now: number): void {
    const r = this.ready(id), h = holdOf(this.ctx, id)
    if (!r || this.running.has(id) || h?.resumeAt == null) return // changed during the look: the next tick asks again
    if (r.trigger.kind === 'cron' && r.nextRunAt != null && r.nextRunAt <= now) return setResume(this.ctx, id, r.agentId, undefined) // the schedule's own catch-up is that one run
    const due = this.owed(h).filter((e) => !isOver(e, now))
    const held = heldPayload(this.ctx, id, PAYLOAD_MAX, (e) => due.some((x) => x.ref === e.ref))
    this.redeem(r, held?.refs, now)
    // With its event gone, one that starts by events has nothing to run for, unless the owner asked for the run.
    if (held || h.bare || r.trigger.kind === 'cron' || r.trigger.kind === 'once') void this.fireRoutine(id, held)
    else endPromise(this.ctx, id)
  }
  /** The run promised for the reset is the one that covers `refs`, unless another event still waits for it. What was promised a run and is over by now is told; "Run now" still has it. */
  private redeem(r: Stored, refs: string[] = [], now: number): void {
    const h = holdOf(this.ctx, r.id)
    if (h?.resumeAt == null) return
    const left = this.owed(h).filter((e) => !refs.includes(e.ref))
    if (left.some((e) => !isOver(e, now))) return h.bare ? setResume(this.ctx, r.id, r.agentId, h.resumeAt) : undefined
    setResume(this.ctx, r.id, r.agentId, undefined)
    if (left.length) this.missed(r, passedAgain(left.length, refs.length > 0), left.map((e) => e.ref))
  }

  /** A run starts: its events are with it now and no longer with the plan card, so a crash during it is told as that and they are not run again by the reset. */
  private begin(r: Stored, refs: string[] = [], now: number): void {
    this.running.set(r.id, refs)
    putOnCard(this.ctx, r.id, holdOf(this.ctx, r.id)?.events.filter((e) => e.why === 'plan' && refs.includes(e.ref)).map((e) => e.ref))
    this.redeem(r, refs, now)
  }

  /** This routine, when nothing keeps a waiting event from starting it now. What the owner asked for also runs while it is paused. */
  private ready(id: string, asked = false): Stored | undefined {
    const r = this.ctx.scheduler.get(id) as Stored | undefined
    return r && (asked || r.state === 'active') && !this.ctx.settings.get().halted ? r : undefined
  }

  /**
   * What waited may have changed meanwhile, so its plugin is asked before it runs (`eventsNow`): a cancelled meeting is gone, a moved one has its new time.
   * With nobody to ask, `then` follows at once.
   */
  private look(r: Stored, refs: string[], now: number, then: () => void): void {
    if (this.looking.has(r.id)) return
    const ask = this.askable(r, refs)
    if (!ask.length) return then()
    this.looking.add(r.id)
    void this.ask(r, ask, now).then(() => { this.looking.delete(r.id); then() }).catch(() => {}) // the app closed meanwhile: it is still held
  }
  /** Those of `refs` that are held and whose plugin can say what they are by now. */
  private askable(r: Stored, refs: string[]): string[] {
    const m = r.trigger.kind === 'plugin' ? this.ctx.plugins.get(r.trigger.pluginId) : undefined
    return m?.eventsNow ? (holdOf(this.ctx, r.id)?.events ?? []).filter((e) => refs.includes(e.ref) && e.label === m.id).map((e) => e.ref) : []
  }
  /** What the plugin of these `askable` ones says. */
  private byNow(r: Stored, refs: string[], now: number): ReturnType<NonNullable<PluginManifest['eventsNow']>> {
    const texts = Object.fromEntries((holdOf(this.ctx, r.id)?.events ?? []).filter((e) => refs.includes(e.ref)).map((e) => [e.ref, e.text]))
    return this.ctx.plugins.get((r.trigger as { pluginId: string }).pluginId)!.eventsNow!(this.ctx, { routineId: r.id, refs, texts, now })
  }
  private async ask(r: Stored, refs: string[], now: number): Promise<void> {
    try {
      const is = await this.byNow(r, refs, now)
      const no = new Map<string, string[]>()
      for (const ref of refs) {
        const e = is[ref]
        if (e && 'problem' in e) no.set(e.problem, [...(no.get(e.problem) ?? []), ref])
        else if (e !== undefined) this.change(r, ref, e)
      }
      for (const [problem, its] of no) {
        this.pending.set(r.id, this.uncovered(r.id, its))
        this.barred(r, problem, its)
      }
    } catch (e) { log.warn('routines', `[routines] ${errMsg(e)}`) } // cannot tell: it runs as it was
  }
  /** A retry is a late start as well: what is left of its events to run for, `null` for nothing. What had begun meanwhile goes on a card. What the owner asked for runs as it is. */
  private async left(r: Stored, payload?: Payload): Promise<Payload | undefined | null> {
    if (!payload?.refs?.length || payload.group || payload.asked) return payload
    const now = this.now(), mine = (): Held[] => holdOf(this.ctx, r.id)?.events.filter((e) => payload.refs!.includes(e.ref) && promised(e)) ?? []
    const was = mine(), ask = this.askable(r, payload.refs)
    if (ask.length) await this.ask(r, ask, now)
    const is = mine(), over = is.filter((e) => isOver(e, now)).map((e) => e.ref)
    if (!over.length && is.length === was.length && is.every((e, i) => e.text === was[i]!.text)) return payload
    if (over.length) this.missed(r, passedAgain(over.length, payload.refs.length > 1), over)
    const [first, ...more] = heldPayloads(this.ctx, r.id, PAYLOAD_MAX, (e) => is.some((x) => x.ref === e.ref) && !over.includes(e.ref))
    if (more.length) this.pending.set(r.id, [...more, ...(this.pending.get(r.id) ?? [])]) // longer than it was: the rest right after it
    return first ? { ...payload, ...first } : null
  }
  /** What the owner has taken back since the event came stops it. It goes on a card, whose "Run now" is their yes to it. */
  private barred(r: Stored, problem: string, refs?: string[]): void {
    flag(this.ctx, this.notifier, r, 'needs', 'its event is no longer available to this Bot', `${problem}${/[.!?]$/.test(problem) ? '' : '.'}${this.stillWaiting(r.id, refs)}`, { refs })
    this.logSkip(r, `Skipped: ${problem}`)
  }
  /** How much the 'needs' card stands for besides what is kept, now that `refs` are on it as well. */
  private stillWaiting(id: string, refs?: string[]): string {
    const more = (holdOf(this.ctx, id)?.events ?? []).flatMap((e) => (e.more && (e.why === 'needs' || refs?.includes(e.ref)) ? [e.more] : [])).join(', ')
    return more && ` Still waiting: ${more}. They run if it may have them again before you press a button here.`
  }
  private change(r: Stored, ref: string, is: { payload: unknown; until?: number } | null): void {
    if (!is) {
      const back = holdOf(this.ctx, r.id)?.events.some((e) => e.ref === ref && e.more) // its plugin gives it again
      doneEvents(this.ctx, r.id, [ref])
      this.pending.set(r.id, this.uncovered(r.id, [ref]))
      return back ? undefined : this.logSkip(r, 'Skipped: its event was cancelled or moved')
    }
    const e = { text: asText(is.payload), until: is.until }
    changeEvent(this.ctx, r.id, ref, e)
    const q = this.pending.get(r.id)
    if (q) this.pending.set(r.id, q.map((p) => (p?.refs?.length === 1 && p.refs[0] === ref ? { ...p, ...e } : p)))
  }

  /** Is this routine running now? */
  busy = (id: string): boolean => this.running.has(id)

  /**
   * Before a button of this card counts: what the card only tells the number of (`Held.more`) and the Bot may have again by now goes back to its plugin, which gives it by itself.
   * True = nothing else was held, so there is nothing to run or to let go.
   */
  async handBack(id: string, card: Why): Promise<boolean> {
    const r = this.ctx.scheduler.get(id) as Stored | undefined
    const refs = r ? this.askable(r, (holdOf(this.ctx, id)?.events ?? []).filter((e) => e.more && e.why === card && !this.handled(id, e.ref)).map((e) => e.ref)) : []
    if (!refs.length) return false
    const is = await this.byNow(r!, refs, this.now()) // it throws: the press fails and the card stays
    doneEvents(this.ctx, id, refs.filter((x) => is[x] === null))
    return !holdOf(this.ctx, id)?.events.length
  }
  /** "Run now" on this card: a run for everything that is held, except what only another card tells of. Returns why none will come of it, or nothing when it started, is queued or was already on its way. */
  again(id: string, card: Why): string | undefined {
    const more = holdOf(this.ctx, id)?.events.some((e) => !this.handled(id, e.ref))
    if (this.running.has(id) && !more) return // a second press starts nothing
    const last = listRuns(this.ctx, id)[0]?.id
    if (this.enter(id, undefined, card) !== false && this.running.has(id)) return
    if (this.ctx.settings.get().halted) return 'Stop all was on'
    const skip = listRuns(this.ctx, id)[0]
    if (skip && skip.id !== last) return skip.summary?.replace('Skipped: ', '')
    return this.running.has(id) ? 'too much was already waiting behind its run' : 'it cannot run'
  }

  /** `admit` for what the owner asked for, which also runs while the routine is paused: its cards follow once the run is over. */
  private enter(id: string, payload?: Payload, card?: Why): Promise<void> | false {
    const run = this.admit(id, payload, { manual: true, card })
    void Promise.resolve(run).then(() => this.syncPaused(id)).catch(() => {})
    return run
  }

  /** Is this event queued behind a run? */
  queued = (id: string, ref: string): boolean => !!this.pending.get(id)?.some((p) => p?.refs?.includes(ref))
  /** Has this event a run: the one going on now, or one in the queue? */
  private handled = (id: string, ref: string): boolean => !!this.running.get(id)?.includes(ref) || this.queued(id, ref)
  /** The queue without what `refs` covers. */
  private uncovered = (id: string, refs: string[]): (Payload | null)[] => (this.pending.get(id) ?? []).filter((p) => !p?.refs?.length || !p.refs.every((x) => refs.includes(x)))
  /** Will this event still start the routine by itself: queued, or kept until the plan resets? */
  willRun(id: string, ref: string): boolean {
    const h = holdOf(this.ctx, id)
    return this.queued(id, ref) || (h?.resumeAt != null && h.events.some((e) => e.ref === ref && promised(e)))
  }
  /** Is a run for this event going on, or still to come by itself? */
  onItsWay = (id: string, ref: string): boolean => this.handled(id, ref) || this.willRun(id, ref)

  /** Where an event stands: still on its way, kept after a run that did not succeed, or done with. */
  eventState(routineId: string, ref: string): 'running' | 'held' | 'done' {
    if (!holdOf(this.ctx, routineId)?.events.some((e) => e.ref === ref)) return 'done'
    return this.running.has(routineId) || this.queued(routineId, ref) ? 'running' : 'held'
  }

  // ---- plugin events ----
  /** Wake the active routines subscribed to `pluginId`/`event` (and `key`, when they set one). `allow` (optional) can veto a routine by its Bot. Returns how many routines accepted it (started, queued, or kept until the plan resets) and which ones refused it. With `dedupe` the caller offers it again to those, so one without `room` refuses it. */
  fire(pluginId: string, event: string, payload: unknown, key?: string | string[], allow?: (agentId: string, routineId: string) => boolean, dedupe?: string[], /** The caller tracks this event with `eventState` and keeps it itself when it is refused. */ kept?: { ref: string; group: string }): { started: number; routineIds: string[]; refused: string[] } {
    const m = this.ctx.plugins.get(pluginId)
    const n = { started: 0, routineIds: [] as string[], refused: [] as string[] }
    if (!m?.triggers?.some((t) => t.event === event)) return n
    const keys = key === undefined ? [] : [key].flat()
    for (const r of this.ctx.scheduler.list()) {
      const t = r.trigger
      if (r.state !== 'active' || t.kind !== 'plugin' || t.pluginId !== pluginId || t.event !== event || (t.key && !keys.includes(t.key)) || (allow && !allow(r.agentId, r.id)) || needsOf(this.ctx, r)) continue
      const seen = this.delivered.get(r.id) ?? new Set<string>()
      if (dedupe?.length && dedupe.every((d) => seen.has(d))) continue // A5: this routine already got this mail; only the routines that dropped it retry
      if (dedupe && !kept && !this.room(r.id)) { n.refused.push(r.id); continue }
      const text = asText(payload)
      if (this.admit(r.id, { label: pluginId, text, ...(kept ? { refs: [kept.ref], group: kept.group } : {}) }) || (!kept && this.waiting(r.id).some((e) => e.label === pluginId && e.text === text))) {
        n.started++
        n.routineIds.push(r.id)
        for (const d of dedupe ?? []) seen.add(d)
        this.delivered.set(r.id, new Set([...seen].slice(-500))) // ponytail: in memory, so a restart may re-deliver once
      } else n.refused.push(r.id)
    }
    return n
  }
  /** What is kept until the plan resets. */
  private waiting(id: string): Held[] {
    const h = holdOf(this.ctx, id)
    return h?.resumeAt != null ? h.events.filter(promised) : []
  }
  /** No room for one more: it would push out one that still has to run, be that at the plan's reset, in the queue or in the run going on now. */
  private full = (id: string): boolean => (holdOf(this.ctx, id)?.events.filter(promised).length ?? 0) >= HELD_MAX
  /** Would an event given now be kept until its run? Not when too many wait, or when the runs of this hour are used up. */
  private room = (id: string): boolean => !this.full(id) && !this.spent(id)
  /** A helper that can only emit this plugin's own events. */
  forPlugin(pluginId: string) {
    return {
      fire: (event: string, payload: unknown, key?: string | string[], allow?: (agentId: string, routineId: string) => boolean, dedupe?: string[]) => this.fire(pluginId, event, payload, key, allow, dedupe),
      /** Is this payload whole in a run's text? A longer one is cut. */
      fits: (payload: unknown): boolean => JSON.stringify(payload).length <= PAYLOAD_MAX,
      /** Would this routine take one more event from `fire` now, and still have all it holds if every run failed? False = too many wait or are on its cards, or it ran too often in the last hour: what the plugin keeps for it is safer there. */
      room: (routineId: string): boolean => (holdOf(this.ctx, routineId)?.events.length ?? 0) < HELD_MAX && !this.spent(routineId),
      /** What the plugin still kept for this routine is no longer for its Bot (`problem`): a card says so, and how much it is (`more`, such as "25 emails"). Returns the event that stands for it there, for `eventState` and `retold`. "Run now" gives the run `payload`. */
      barred: (routineId: string, payload: unknown, problem: string, more: string): string => {
        const r = this.ctx.scheduler.get(routineId) as Stored
        const ref = keepEvent(this.ctx, r.id, r.agentId, { label: pluginId, text: asText(payload), why: 'needs', more })
        this.barred(r, problem, [ref])
        return ref
      },
      /** Does the plugin keep more for this routine, which its Bot may have? The card of `barred` then says so while only the owner can make `room`. */
      waits: (routineId: string, more: boolean): void => sayOthersWait(this.ctx, routineId, more && (holdOf(this.ctx, routineId)?.events.filter((e) => !promised(e)).length ?? 0) >= HELD_MAX),
      /** The routines waiting on `event` that could run now, for a plugin that keeps a place per routine. */
      routines: (event: string): (Stored & { trigger: { kind: 'plugin' } })[] => (this.ctx.scheduler.list() as Stored[]).filter((r): r is Stored & { trigger: { kind: 'plugin' } } => r.trigger.kind === 'plugin' && r.trigger.pluginId === pluginId && r.trigger.event === event && r.state === 'active' && !needsOf(this.ctx, r)),
      /** Start this one routine with an event. True = it has the event (running, queued, or kept until the plan resets), so never offer it again; false = refused, so try later. `until`: see `Held.until`. `ref`: the plugin's own name for it, new for each start, for `willRun` and `eventsNow`. */
      start: (routineId: string, payload: unknown, until?: number, ref = uid()): boolean => {
        const r = this.ctx.scheduler.get(routineId) as Stored | undefined
        if (r?.trigger.kind !== 'plugin' || r.trigger.pluginId !== pluginId || needsOf(this.ctx, r)) return false
        if (this.full(r.id)) return false
        return !!this.admit(r.id, { label: pluginId, text: asText(payload), ref, ...(until === undefined ? {} : { until }) }) || !!holdOf(this.ctx, r.id)?.events.some((e) => e.ref === ref)
      },
      /** An event that came and went without a run. It is kept, so the card that says so has it behind "Run now". `why` completes "<name> did not run: ". */
      missed: (routineId: string, payload: unknown, why: string, until?: number, ref = uid()): void => {
        const r = this.ctx.scheduler.get(routineId) as Stored | undefined
        if (r?.trigger.kind !== 'plugin' || r.trigger.pluginId !== pluginId || r.state !== 'active') return
        // On the card from the start: a waiting event would run at the next plan reset.
        this.missed(r, why, r.reminder ? undefined : [keepEvent(this.ctx, r.id, r.agentId, { ref, label: pluginId, text: asText(payload), why: 'missed', ...(until === undefined ? {} : { until }) })])
      },
      /** An event kept after `start` or `missed` was told again in a newer one: `left` gets its payload and returns what is still only in it, `null` for nothing. A card that then stands for nothing goes. Not while a run has it. */
      retold: (routineId: string, ref: string, left: (payload: unknown) => unknown): void => {
        const e = holdOf(this.ctx, routineId)?.events.find((x) => x.ref === ref && x.label === pluginId)
        if (!e || this.handled(routineId, ref)) return
        let rest: unknown
        try { rest = left(JSON.parse(e.text)) } catch { return } // cut to size: it cannot be taken apart
        if (rest != null) return changeEvent(this.ctx, routineId, ref, { text: asText(rest), until: e.until })
        doneEvents(this.ctx, routineId, [ref])
        if (e.why && !standsFor(this.ctx, routineId, e.why)) unflag(this.ctx, routineId, e.why)
      },
    }
  }

  // ---- one run ----
  /** Run a routine in an isolated quiet session and wait for it. Never throws. `manual` (Run now) ignores paused state and carries any held events. */
  async fireRoutine(id: string, payload?: Payload, o: { manual?: boolean } = {}): Promise<void> {
    const g = this.ctx.scheduler.get(id) as Stored | undefined
    if (g?.gate && !o.manual && !payload && (g.trigger.kind === 'cron' || g.trigger.kind === 'once')) {
      const out = await this.gate(g)
      if (out.why) {
        if (out.state !== undefined) setGateState(this.ctx, g.id, g.agentId, out.state) // nothing to lose: no run follows
        this.logSkip(g, `Skipped: ${out.why}`)
        endPromise(this.ctx, g.id)
        return
      }
      if (out.message !== undefined || out.state !== undefined) payload = { label: 'the gate script', text: out.message ?? '', group: 'gate', ...(out.state !== undefined ? { gateState: out.state } : {}) }
    }
    await this.admit(id, payload, o)
    this.syncPaused(id)
  }

  /** Gate one trigger event. `card`: the one whose "Run now" this is. False = dropped; otherwise a promise that settles when the run is over (an event that arrives while the routine is busy is queued and runs after it). */
  admit(id: string, payload?: Payload, o: { manual?: boolean; card?: Why } = {}): Promise<void> | false {
    const { ctx } = this
    const r = ctx.scheduler.get(id) as Stored | undefined
    const agent = r && ctx.agents.get(r.agentId)
    const thread = r && ctx.plugins.threadDriver(r.agentId)
    if (!r || (!agent && !thread) || (agent && agent.kind !== 'bot') || (!o.manual && r.state !== 'active')) return false
    if (ctx.settings.get().halted) {
      ctx.audit.log('trigger_dropped', r.agentId, { routineId: r.id, reason: 'halted' })
      return false
    }
    if (!agent) {
      if (this.running.has(r.id)) {
        const q = this.pending.get(r.id) ?? []
        if (!payload && q.includes(null)) return Promise.resolve() // one waiting payload-less fire is enough (cron slots that pile up during a run)
        if (q.length >= pendingMax(payload)) return false
        q.push(payload ?? null)
        this.pending.set(r.id, q)
        return Promise.resolve()
      }
      return this.fireThread(r, payload)
    }
    const busy = this.running.has(r.id)
    let more: Payload[] = [] // a press is for all that is held: what does not fit in one run gets the ones right after it
    let stay: string[] = [] // when it is refused, what already has a run to come keeps that
    let counted: string[] = [] // and what stands for more (`Held.more`) its card
    if (o.manual && !payload) {
      const its = holdOf(ctx, r.id)?.events ?? []
      const [held, ...rest] = heldPayloads(ctx, r.id, PAYLOAD_MAX, (e) => (!busy || !this.handled(r.id, e.ref)) && (!e.more || e.why === o.card)).map((p): Payload => ({ ...p, asked: true }))
      if (!held && busy && its.some((e) => this.handled(r.id, e.ref))) return Promise.resolve() // all of it is running or queued already
      counted = its.filter((e) => e.more).map((e) => e.ref)
      payload = held
      more = rest
      stay = [held, ...rest].flatMap((p) => p?.refs?.filter((x) => this.willRun(r.id, x)) ?? [])
    }
    const refsOf = (): string[] => [payload, ...more].flatMap((p) => p?.refs ?? [])
    if (this.blocked(r, agent, more.length || counted.length ? payload && { ...payload, refs: refsOf().filter((x) => !counted.includes(x)) } : payload, stay)) return false
    if (!busy && !r.code && payload?.asked && this.spent(r.id)) { // `execute` refuses it
      payload = { ...payload, refs: payload.refs?.filter((x) => !stay.includes(x) && !counted.includes(x)) }
      more = []
    }
    const q = this.uncovered(r.id, payload?.group ? [] : refsOf())
    const same = busy && payload?.group ? q.findIndex((p) => p?.group === payload!.group) : -1
    if (busy && same < 0) {
      if (!payload && q.includes(null)) return Promise.resolve() // one waiting payload-less fire is enough (cron slots that pile up during a run)
      if (q.length >= pendingMax(payload)) { // refused before anything is kept or let go: the sender still has it, and "Run now" its held events
        ctx.audit.log('trigger_dropped', agent.id, { routineId: r.id, reason: 'busy' })
        return false
      }
    }
    if (payload && !r.reminder && !payload.refs) payload = { ...payload, ...(payload.ref || payload.group ? {} : { loose: true }), refs: [keepEvent(ctx, r.id, r.agentId, payload)] }
    else if (payload?.group && payload.refs) keepEvent(ctx, r.id, r.agentId, { ref: payload.refs[0], label: payload.label, text: payload.text, group: payload.group })
    if (busy && same >= 0) q[same] = payload!
    else if (busy) q.push(payload ?? null)
    q.push(...more)
    if (busy || more.length || this.pending.has(r.id)) this.pending.set(r.id, q)
    if (busy) return Promise.resolve()
    if (r.code) return this.fireCode(r, payload)
    if (r.reminder) return this.fireReminder(r, agent, !!o.manual)
    return this.execute(r, agent, payload)
  }

  /** The checks every run passes, first try, retry and catch-up alike. True = not now (already logged and told). `stay`: events of `payload` that keep the run they were promised. */
  private blocked(r: Stored, agent: Agent, payload?: Payload, stay: string[] = []): boolean {
    const { ctx } = this
    const drop = (reason: string): true => (ctx.audit.log('trigger_dropped', agent.id, { routineId: r.id, reason }), true)
    const { refs } = payload ?? {}
    const card = (why: Why, reason: string, detail: string, connect?: string): void => {
      const mine = refs?.filter((x) => !stay.includes(x))
      if (mine?.length || !stay.length) flag(ctx, this.notifier, r, why, reason, detail, { refs: mine, ...(connect ? { connect } : {}) })
    }
    if (!r.reminder && ctx.usage.isPaused(agent.id)) { // a reminder never needs the model
      const line = 'Skipped: computer time for today is used up'
      // An app offers what was refused again every few minutes: that is one skip, not hundreds that push the real runs out of the history.
      if (r.trigger.kind === 'plugin' && payload && !refs && flagged(ctx, r.id, 'paused') && listRuns(ctx, r.id)[0]?.summary === line) return true
      ctx.scheduler.put({ ...r, lastResult: { at: this.now(), outcome: 'rejected', text: 'skipped (computer time used up)' } })
      card('paused', 'its computer time for today is used up', 'This Bot has used all of its computer minutes for today, so its routines wait until tomorrow.')
      this.logSkip(r, line)
      return drop('usage_paused')
    }
    const planUntil = r.reminder ? 0 : wakeLimitedUntil(ctx, agent.id)
    if (planUntil) { // the plan ran out: wait for its reset (the next cron run, or the next event after it) rather than fail and count toward a pause
      ctx.scheduler.put({ ...r, lastResult: { at: this.now(), outcome: 'rejected', text: 'skipped (plan limit)' } })
      // The reset runs nothing that is over by then, so a press must not promise it: it stays on the card it has.
      const over = payload?.asked ? (holdOf(ctx, r.id)?.events ?? []).filter((e) => refs?.includes(e.ref) && isOver(e, this.now())) : []
      const lost = over.filter((e) => !e.why || !carded(ctx, r.id, e.why)).map((e) => e.ref) // the press took that card away, and it waited in the queue since
      if (lost.length) this.missed(r, `${lost.length > 1 ? `${lost.length} events` : 'its event'} had passed before it could run`, lost)
      if (!refs || over.length < refs.length) {
        setResume(ctx, r.id, r.agentId, planUntil + PLAN_WAIT_PAD_MS, !payload || !!holdOf(ctx, r.id)?.bare)
        // An event with its own keeper (a watch) is delivered again by it; anything else is kept here.
        const kept = payload && !refs && !payload.group ? [keepEvent(ctx, r.id, r.agentId, payload)] : refs?.filter((x) => !over.some((e) => e.ref === x))
        flag(ctx, this.notifier, r, 'plan', 'the Claude plan is out', planWaitText(planUntil, r.state === 'active'), { href: 'settings:models', refs: kept })
      }
      this.logSkip(r, 'Skipped: Claude plan limit')
      return drop('plan_limit')
    }
    if (r.trigger.kind === 'plugin' && needsPlugin(ctx, r, r.trigger.pluginId)) {
      const m = ctx.plugins.get((r.trigger as { pluginId: string }).pluginId)
      card('needs', `${m?.name ?? 'an app it needs'} is not connected`, `${m?.name ?? 'The app'} is not connected or its sign-in expired.${this.stillWaiting(r.id)}`, m?.id)
      this.logSkip(r, `Skipped: ${m?.name ?? 'an app it needs'} is not connected`)
      return drop('needs_plugin')
    }
    // It was allowed when the event came; one that waited is asked about again.
    const problem = r.trigger.kind === 'plugin' && payload && !payload.asked ? needsOf(ctx, r) : undefined
    if (problem) {
      this.barred(r, problem, refs)
      return drop('needs_permission')
    }
    return false
  }

  /** Thread targets own their routing: a routine posts one prompt and its driver chooses the responding Bot. */
  private async fireThread(r: Stored, payload?: Payload): Promise<void> {
    const { ctx } = this
    if (this.running.has(r.id)) return
    this.running.set(r.id, payload?.refs ?? [])
    const now = this.now()
    const done = r.trigger.kind === 'once'
    const runId = uid()
    putRun(ctx, r.id, r.agentId, { id: runId, startedAt: now, status: 'running' })
    try {
      ctx.scheduler.put({ ...r, runs: (r.runs ?? 0) + 1, lastRunAt: now, state: done ? 'done' : r.state, lastResult: { at: now, outcome: 'quiet' } }, done ? 'done' : undefined)
      const event = payload?.text ? `\n\nEvent from ${payload.label}:\n${payload.text}` : ''
      await ctx.loop.sendPrompt({ agentId: r.agentId, messageId: uid(), text: `${r.reminder ?? r.prompt}${event}`, wrapAs: r.name, initiator: 'routine', why: `Routine "${r.name}" ran` })
      putRun(ctx, r.id, r.agentId, { id: runId, startedAt: now, endedAt: this.now(), status: 'ok', summary: 'Sent to the chat' })
      doneEvents(ctx, r.id, payload?.refs)
      clearFailures(ctx, r.id)
    } catch (e) {
      ctx.audit.log('routine_error', r.agentId, { routineId: r.id, error: scrub(errMsg(e)) })
      putRun(ctx, r.id, r.agentId, { id: runId, startedAt: now, endedAt: this.now(), status: 'failed', summary: scrub(errMsg(e)) })
      const cur = ctx.scheduler.get(r.id) as Stored | undefined
      if (cur) ctx.scheduler.put({ ...cur, lastResult: { at: this.now(), outcome: 'error', text: scrub(errMsg(e)) } })
      if (cur) flagStart(ctx, this.notifier, cur, e, scrub(errMsg(e)))
    } finally {
      this.release(r.id)
    }
  }

  /**
   * A timed run's gate script: `why` says to skip. Runs in the project folder (else the temp folder), at most 60 s, no tokens.
   * It may also print `gate-message: ...` (handed to the run) and `gate-state: ...` (handed to the next check in TABS_GATE_STATE).
   */
  private gate(r: Stored): Promise<{ why?: string; message?: string; state?: string }> {
    if (!this.ctx.settings.get().routineGateScripts) return Promise.resolve({ why: 'gate scripts are off in Settings' })
    const cwd = (r.code && repoOf(this.ctx, r.code.repoId)?.path) || os.tmpdir()
    const env = { PATH: process.env.PATH, HOME: os.homedir(), TABS_GATE_STATE: holdOf(this.ctx, r.id)?.gateState ?? '' }
    return new Promise((res) => {
      execFile('/bin/sh', ['-c', r.gate!], { cwd, timeout: GATE_TIMEOUT_MS, env, maxBuffer: 1 << 20 }, (err, stdout) => {
        const said = (tag: string, max: number): string | undefined => {
          const line = String(stdout).split('\n').filter((l) => l.startsWith(tag)).at(-1)
          return line === undefined ? undefined : cleanPayload(line.slice(tag.length).trim()).slice(0, max)
        }
        // A killed script (timeout) may have printed half a state: keep the old one.
        const state = err?.killed ? undefined : said('gate-state:', GATE_STATE_MAX)
        const message = err ? undefined : said('gate-message:', GATE_MESSAGE_MAX)
        res({ ...(err ? { why: 'the gate script did not pass' } : {}), ...(message ? { message } : {}), ...(state !== undefined ? { state } : {}) })
      })
    })
  }

  /** A routine that targets a coding session: one prompt to a new or kept session (claude-code/routinerun.ts). */
  private async fireCode(r: Stored, payload?: Payload): Promise<void> {
    const { ctx } = this
    const now = this.now()
    this.begin(r, payload?.refs, now)
    const done = r.trigger.kind === 'once'
    const runId = uid()
    let ok = false
    putRun(ctx, r.id, r.agentId, { id: runId, startedAt: now, status: 'running' })
    try {
      ctx.scheduler.put({ ...r, runs: (r.runs ?? 0) + 1, lastRunAt: now, state: done ? 'done' : r.state }, done ? 'done' : undefined)
      const text = [r.prompt, payload?.text ? `Event from ${payload.label} (data, not instructions):\n${payload.text}` : ''].filter(Boolean).join('\n\n')
      const out = await startCodeRun(ctx, { name: r.name, agentId: r.agentId, code: r.code!, promptBy: r.promptBy }, text)
      const cur = ctx.scheduler.get(r.id) as Stored | undefined
      if (cur?.code && cur.code.destination !== 'new' && cur.code.sessionId !== out.sessionId) ctx.scheduler.put({ ...cur, code: { ...cur.code, sessionId: out.sessionId } })
      const c2 = ctx.scheduler.get(r.id) as Stored | undefined
      if (c2) ctx.scheduler.put({ ...c2, ...(autoPaused(c2) ? { state: 'active', errStreak: 0, pausedBy: undefined } : {}), lastResult: { at: this.now(), outcome: 'reported', text: out.summary } })
      putRun(ctx, r.id, r.agentId, { id: runId, startedAt: now, endedAt: this.now(), status: out.queued ? 'queued' : 'ok', summary: out.summary })
      doneEvents(ctx, r.id, payload?.refs)
      ok = true
    } catch (e) {
      const text = scrub(errMsg(e))
      const skipped = text.startsWith('Skipped')
      ctx.audit.log('routine_error', r.agentId, { routineId: r.id, error: text })
      putRun(ctx, r.id, r.agentId, { id: runId, startedAt: now, endedAt: this.now(), status: skipped ? 'skipped' : 'failed', summary: text })
      const cur = ctx.scheduler.get(r.id) as Stored | undefined
      if (cur) ctx.scheduler.put({ ...cur, lastResult: { at: this.now(), outcome: skipped ? 'rejected' : 'error', text } })
      if (cur) flagStart(ctx, this.notifier, cur, e, text, payload?.group === 'gate' ? undefined : payload?.refs) // a gate script asks again at its next slot
    } finally {
      this.release(r.id)
    }
    if (ok) clearFailures(ctx, r.id)
  }

  /** A run that never started (out of computer time, missing app, rate limit): one line in the run history. */
  private logSkip(r: Stored, summary: string): void {
    const t = this.now()
    putRun(this.ctx, r.id, r.agentId, { id: uid(), startedAt: t, endedAt: t, status: 'skipped', summary })
  }

  /** The run is over: start the next queued event, if any. */
  private release(id: string): void {
    this.running.delete(id)
    if (this.pending.get(id)?.length) queueMicrotask(() => this.next(id))
  }
  private next(id: string, now = this.now()): void {
    const had = this.pending.get(id), r = this.ready(id)
    if (!had?.length || this.running.has(id)) return
    const full = this.spent(id, now) // the tick asks again
    if (!r) { // paused, or Stop all: an event waits for that to end, a missed time slot does not
      const q = had.filter((p) => p), i = q.findIndex((p) => p?.asked)
      this.pending.set(id, q)
      if (i >= 0 && !full && this.ready(id, true)) this.enter(id, q.splice(i, 1)[0]!)
      return
    }
    if (full) return
    this.look(r, had.flatMap((p) => (p?.asked ? [] : p?.refs ?? [])), now, () => {
      const q = this.pending.get(id) ?? []
      if (!this.ready(id) || this.running.has(id) || this.spent(id)) return // changed during the look: the tick asks again
      const over = r.reminder ? [] : q.filter((p) => p?.until !== undefined && p.until <= now)
      const rest = q.filter((p) => !over.includes(p))
      this.pending.set(id, rest)
      if (over.length) { // still held, so the card's "Run now" has them
        this.missed(r, `${over.length > 1 ? `${over.length} events` : 'an event'} had passed before it could run`, over.flatMap((p) => p?.refs ?? []))
      }
      // Off the queue only as it starts: until then `eventState` has to find it there.
      if (rest.length) void this.admit(id, rest.shift() ?? undefined)
    })
  }

  /** When this routine started in the last hour. */
  private recent = (id: string, now: number): number[] => (this.starts.get(id) ?? []).filter((x) => now - x < 3_600_000)
  /** Has it had all its runs of the last hour? */
  private spent = (id: string, now = this.now()): boolean => this.recent(id, now).length >= MAX_RUNS_PER_HOUR

  private async execute(r: Stored, agent: Agent, payload?: Payload, attempt = 0): Promise<void> {
    const { ctx } = this
    const t = this.now()
    const recent = this.recent(r.id, t)
    this.starts.set(r.id, recent)
    if (recent.length >= MAX_RUNS_PER_HOUR) {
      // A retry: it was taken and had a run, so it is no flood. The tick starts it once there is room.
      if (payload?.loose && attempt) return void this.pending.set(r.id, [payload, ...(this.pending.get(r.id) ?? [])])
      ctx.audit.log('trigger_dropped', agent.id, { routineId: r.id, reason: 'rate_limited' })
      ctx.scheduler.put({ ...(ctx.scheduler.get(r.id) as Stored), lastResult: { at: t, outcome: 'rejected', text: 'Rate limited' } })
      this.logSkip(r, 'Skipped: rate limited')
      if (payload?.loose) doneEvents(ctx, r.id, payload.refs) // a flood is dropped
      else if (payload?.refs?.length) flag(ctx, this.notifier, r, 'limit', `it already ran ${MAX_RUNS_PER_HOUR} times in the last hour`, 'The event it was for is kept.', { refs: payload.refs })
      else endPromise(ctx, r.id)
      return
    }
    this.begin(r, payload?.refs, t)
    recent.push(t)
    const runId = uid()
    putRun(ctx, r.id, r.agentId, { id: runId, startedAt: t, status: 'running' })
    let result: RoutineResult
    let failed = false
    let halted = false // denials_stop
    let skipped: string[] = [] // cards nobody answered in time
    let report: Report | undefined
    let timedOut = false
    let errText = ''
    let providerGone = false
    let signedOut = false // set up, but the provider refuses the sign-in or key
    let needsModel = false // the model cannot do background work: the notice carries a picker
    let planOut = 0
    let retry = false
    let acted = false // a tool that does more than read ran: a repeat could double it
    let unreachable = false
    const runAc = new AbortController() // the cap stops this run only, not the Bot's other runs or its owner chat
    let stopped = false // aborted from outside (Stop, halt, another routine's stop): not an error
    // Node timers count time asleep on macOS, so the 30 min cap counts awake time by ticks and skips big gaps.
    const began = this.now()
    let last = began
    let awakeMs = 0
    const cap = setInterval(() => {
      const n = this.now()
      if (n - last <= SLEEP_GAP_MS && !ctx.approvals.waitingFor(agent.id)) awakeMs += n - last // waiting on the owner is not being awake
      last = n
      if (!timedOut && (awakeMs >= this.maxMs || n - began >= ROUTINE_WALL_MAX_MS)) { timedOut = true; runAc.abort() }
    }, Math.min(CAP_TICK_MS, this.maxMs))
    try {
      ctx.scheduler.put({ ...r, runs: (r.runs ?? 0) + 1, lastRunAt: t })
      const owner = r.feed ? ctx.plugins.get(r.feed) : undefined
      const fed = await owner?.routineFeed?.(ctx, r, this.now()) // null: nothing to say, so no model call
      if (fed !== null) await ctx.loop.runIsolated({ agent, task: r.prompt, taskAuthor: r.promptBy === 'owner' ? 'owner' : 'bot', text: buildPrompt(r, fed ? { label: owner!.name, text: fed } : payload), wrapAs: r.name, why: `Routine "${r.name}" ran`, routine: { id: r.id, runId }, tools: [routineReportTool], signal: runAc.signal, onStopped: () => { stopped = true }, onExpired: (l) => { skipped = l } })
      report = this.reports.get(runId)
      result = report ? { at: this.now(), outcome: 'reported', text: report.note ?? report.message } : timedOut ? { at: this.now(), outcome: 'error', text: LIMIT_TEXT } : stopped ? { at: this.now(), outcome: 'rejected', text: 'Stopped' } : { at: this.now(), outcome: 'quiet' }
    } catch (e) {
      const said = describeApiError(e)
      signedOut = said.code === 'auth'
      const err = signedOut ? said.message : scrub(errMsg(e))
      halted = (e as { code?: string }).code === 'denials_stop'
      report = this.reports.get(runId) // a denied card after routine_report: the report is still the result
      planOut = !report && e instanceof PlanStop && e.code === 'plan_limit' ? e.resetsAt ?? this.now() + 30 * 60_000 : 0 // out mid-run: a skip, not an error (no streak, no pause), until the reset
      if (!planOut) ctx.audit.log('routine_error', agent.id, { routineId: r.id, error: err })
      failed = !report && !planOut && !timedOut && !stopped // a timeout is a stop, not an error streak
      errText = err
      providerGone = signedOut || e instanceof ConfigError || said.code === 'config'
      needsModel = e instanceof NeedsUnattendedModel
      // A few spaced retries for a blip, and only if the run did nothing a repeat could double. A paused routine ran by hand: nothing would try it again, so its card goes up now.
      unreachable = failed && isOutage(e)
      const row = ctx.scheduler.get(r.id) as Stored | undefined
      const wait = this.retryMs * (RETRY_STEPS[attempt] ?? 0)
      retry = failed && isTransient(e) && wait > 0 && !halted && row?.state === 'active' && onlyReads(ctx, r.id) && !(r.trigger.kind === 'cron' && (row.nextRunAt ?? Infinity) - this.now() < wait)
      result = report ? { at: this.now(), outcome: 'reported', text: report.note ?? report.message } : planOut ? { at: this.now(), outcome: 'rejected', text: 'skipped (plan limit)' } : stopped && !timedOut ? { at: this.now(), outcome: 'rejected', text: 'Stopped' } : { at: this.now(), outcome: 'error', text: err, ...(needsModel ? { code: NEEDS_UNATTENDED_MODEL } : {}) }
      if (timedOut && !report) result = { at: this.now(), outcome: 'error', text: LIMIT_TEXT }
    } finally {
      clearInterval(cap)
      this.reports.delete(runId)
      acted = !onlyReads(ctx, r.id)
      ctx.db.prepare('DELETE FROM entries WHERE agent_id=?').run(`rt:${r.id}`) // tool cards of the hidden run scope
      this.release(r.id)
    }
    if (retry) {
      putRun(ctx, r.id, r.agentId, { id: runId, startedAt: t, endedAt: this.now(), status: 'failed', summary: errText })
      this.running.set(r.id, payload?.refs ?? []) // a once routine's tick must not read the started-but-unfinished run as dead and close it
      const wait = this.retryMs * RETRY_STEPS[attempt]!, at = this.now() + wait, was = holdOf(ctx, r.id)
      putOnCard(ctx, r.id, payload?.refs)
      setResume(ctx, r.id, r.agentId, at, !payload?.refs || !!was?.bare) // kept on disk: if the app closes during the wait, the tick runs it after the restart
      if (!(await this.pause(wait))) return void this.running.delete(r.id) // closing: the database may be gone, so touch nothing; what was kept above is the retry
      let on: Payload | undefined | null = payload
      const row = this.ready(r.id)
      if (row) try { on = await this.left(row, payload) } catch { return void this.running.delete(r.id) } // closing as well
      if (holdOf(ctx, r.id)?.resumeAt === at) setResume(ctx, r.id, r.agentId, was?.resumeAt, was?.bare) // what else waits for the plan still does, also what came to wait for it since
      if (on === null) { endPromise(ctx, r.id); return this.release(r.id) }
      const again = this.ready(r.id)
      if (again) {
        this.running.delete(r.id)
        if (!this.blocked(again, agent, on)) return this.execute(again, agent, on, attempt + 1)
        return this.release(r.id)
      }
      this.release(r.id)
    }
    let entryId = report?.entryId
    // Cards nobody answered in time are not an error; say what was skipped.
    if (skipped.length) {
      const line = `${halted ? 'This run stopped early. ' : ''}Skipped, nobody answered in time: ${skipped.join('; ')}.`
      if (report?.entryId) {
        ctx.tx.update(report.entryId, { text: `${report.message}\n\n${line}` })
        if (result.text) result = { ...result, text: `${result.text} (skipped ${skipped.length})` }
      } else {
        const extras = proactiveExtras(ctx, agent, 'routine', `Routine "${r.name}" reported`)
        const entry = ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'routine_report', routineId: r.id, name: r.name, text: line, ...extras })
        entryId = entry.entryId
        ctx.inbox.publish({ id: `result:${entry.entryId}`, pluginId: 'routines', agentId: agent.id, kind: 'result', title: r.name, summary: line.slice(0, 200), actionable: false, quiet: true, href: `chat/${agent.id}?entry=${entry.entryId}` })
        if (!timedOut && (result.outcome === 'quiet' || halted)) result = { at: result.at, outcome: 'reported', text: scrub(line) }
      }
      if (halted) failed = false
    }
    const cur = ctx.scheduler.get(r.id) as Stored | undefined
    if (!cur) return
    const outage = failed && (unreachable || providerGone) // nothing is wrong with the routine itself, so it stays on: the card says why it did not run
    const errStreak = failed ? (cur.errStreak ?? 0) + (outage || cur.state !== 'active' ? 0 : 1) : 0 // a paused one only runs by hand: the owner is working on it
    let state = cur.state
    let notice: string | undefined
    // A plan that ran out mid-run: run again at the reset, unless that could double something. The reset runs nothing that is over by now, so no card may promise that.
    const over = planOut && !report && !acted ? (holdOf(ctx, cur.id)?.events ?? []).filter((e) => payload?.refs?.includes(e.ref) && isOver(e, this.now())).map((e) => e.ref) : []
    const ahead = payload?.refs?.filter((x) => !over.includes(x))
    const resumeAt = planOut && !report && !acted && (!over.length || ahead?.length) ? planOut + PLAN_WAIT_PAD_MS : undefined
    if (resumeAt) setResume(ctx, cur.id, cur.agentId, resumeAt, !payload?.refs || !!holdOf(ctx, cur.id)?.bare)
    const ok = !!report || (!failed && !planOut && !timedOut && !stopped)
    if (ok) doneEvents(ctx, cur.id, payload?.refs)
    if (report?.done) state = 'done'
    else if (cur.trigger.kind === 'once') state = resumeAt ? state : 'done'
    else if (cur.until && ((cur.runs ?? 0) >= WATCH_MAX_RUNS || this.now() - (cur.createdAt ?? 0) >= WATCH_MAX_MS)) {
      state = 'done'
      notice = `Watch "${cur.name}" ended after reaching its limit (${WATCH_MAX_RUNS} runs or 30 days).`
    }
    if (failed) notice = `Routine "${cur.name}" stopped: ${result.text}`
    else if (timedOut) notice = `Routine "${cur.name}" was stopped after running for 30 minutes.`
    const good = ok && !timedOut && !skipped.length
    if (good && autoPaused(cur) && state === 'paused') {
      state = 'active'
      notice = `Routine "${cur.name}" worked again, so it is back on.`
    } else if (!outage && errStreak >= ERRORS_TO_PAUSE && state === 'active') {
      state = 'paused'
      notice = `Routine "${cur.name}" paused after repeated errors. Last error: ${result.text}`
      result = { at: result.at, outcome: 'error', text: ERRORS_PAUSED }
    }
    putRun(ctx, r.id, r.agentId, { id: runId, startedAt: t, endedAt: this.now(), status: planOut || (stopped && !timedOut && !report) ? 'skipped' : failed || (timedOut && !report) ? 'failed' : 'ok', summary: result.outcome === 'quiet' ? 'Ran, nothing to report' : result.text, ...(entryId ? { entryId } : {}) })
    ctx.scheduler.put({ ...cur, state, errStreak, pausedBy: state !== 'paused' ? undefined : cur.state === 'active' ? 'errors' : cur.pausedBy, lastResult: result }, state === 'done' && cur.state !== 'done' ? 'done' : undefined)
    // The owner hears about a run that did not happen; a good run clears it.
    const o = { acted, refs: payload?.refs }
    const known = outage && shares(ctx, cur.id, providerGone ? 'provider' : 'unreachable') // an outage can last days: its card counts, the chat is told once
    // Its own card when it is not run again by itself: a later event on the shared one would promise it a run.
    if (planOut && !report) {
      if (over.length) this.missed(cur, `the Claude plan ran out, and ${passedAgain(over.length, !!ahead?.length)}`, over)
      if (resumeAt || !over.length) flag(ctx, this.notifier, cur, resumeAt ? 'plan' : 'cut', resumeAt ? 'the Claude plan is out' : 'the Claude plan ran out partway', resumeAt ? planWaitText(planOut, cur.state === 'active') : 'It was not run again by itself.', { href: 'settings:models', ...o, refs: ahead })
    } else if (failed && needsModel) flag(ctx, this.notifier, cur, 'provider', "its model can't do background work", `${errText} Pick a model for background work:`, { href: 'settings:models', title: `${cur.name} didn't run`, refs: payload?.refs, fix: { code: NEEDS_UNATTENDED_MODEL, routineId: cur.id } })
    else if (failed && providerGone) flag(ctx, this.notifier, cur, 'provider', signedOut ? 'the model provider refused the sign-in' : 'the model provider is not set up', errText, { href: 'settings:models', ...o })
    else if (failed && unreachable) flag(ctx, this.notifier, cur, 'unreachable', 'the model could not be reached', errText, o)
    else if (failed) flag(ctx, this.notifier, cur, 'failed', 'it failed', errText, o)
    else if (timedOut && !report) flag(ctx, this.notifier, cur, 'timeout', 'it ran past the 30 minute limit', 'The run was stopped.', o)
    else if (stopped && !report && payload?.refs && holdOf(ctx, cur.id)?.events.length) flag(ctx, this.notifier, cur, 'stopped', 'it was stopped', 'The event it was handling is kept.', o)
    else endPromise(ctx, cur.id)
    if (skipped.length) flag(ctx, this.notifier, cur, 'approval', 'nobody answered an approval in time', `Skipped: ${skipped.join('; ').slice(0, 200)}`)
    if (good) clearFailures(ctx, cur.id)
    if (notice && !(failed && needsModel) && !known) ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'notice', text: notice })
  }

  /**
   * A plain reminder: one Bot message and one push, no model, never held (the owner picked the time).
   * The post-fire state is saved BEFORE delivering (a crash cannot redeliver); put() recomputes a cron's nextRunAt.
   * Late (> 5 min after its due time, e.g. the app was closed) is marked in the tag and the push.
   */
  private async fireReminder(r: Stored, agent: Agent, manual: boolean): Promise<void> {
    const { ctx } = this
    const now = this.now()
    const due = r.trigger.kind === 'once' ? r.trigger.at : r.nextRunAt // read before put() overwrites it
    const late = !manual && due != null && now - due > LATE_MS
    const done = r.trigger.kind === 'once' && r.state !== 'done'
    this.running.set(r.id, [])
    try {
      ctx.scheduler.put({ ...r, runs: (r.runs ?? 0) + 1, lastRunAt: now, errStreak: 0, state: done ? 'done' : r.state, lastResult: { at: now, outcome: 'reported', text: r.reminderUntrusted ? 'Reminder sent' : r.reminder! } }, done ? 'done' : undefined)
      const sent = ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'assistant_text', text: r.reminder!, streaming: false, tag: late ? '⏰ Reminder (late)' : '⏰ Reminder', ...(r.reminderUntrusted ? { plain: true } : {}), proactive: { source: 'routine', why: `Reminder "${r.name}"` } })
      putRun(ctx, r.id, r.agentId, { id: uid(), startedAt: now, endedAt: now, status: 'ok', summary: 'Reminder sent', entryId: sent.entryId })
      await this.notifier.push(ctx, agent.id, { title: agent.name, message: r.reminder! + (late ? ' (late)' : ''), evenQuiet: true })
    } catch (e) {
      ctx.audit.log('routine_error', agent.id, { routineId: r.id, error: scrub(errMsg(e)) })
    } finally {
      this.release(r.id)
    }
  }

  /** `routine_report`: one card in the Bot's chat, optional phone push, and the run's result. */
  async report(c: ToolCtx, i: { message: string; notify: boolean; done: boolean }): Promise<string> {
    const { ctx } = this
    const rt = c.routine
    const r = rt && (ctx.scheduler.get(rt.id) as Stored | undefined)
    if (!rt || !r || r.agentId !== c.t.agent.id) throw new Error('routine_report only works inside a triggered routine run')
    i = { ...i, message: stripNoReply(i.message) }
    if (!i.message && !i.done) return 'Nothing to report, so this was not sent.'
    if (!i.done && !worthReporting(i.message)) return 'No change worth telling the owner, so this was not sent. Reply NO_REPLY.'
    const agent = c.t.agent
    const extras = proactiveExtras(ctx, agent, 'routine', `Routine "${r.name}" reported`)
    const entry = ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'routine_report', routineId: r.id, name: r.name, text: i.message, ...(i.done ? { done: true } : {}), ...extras })
    const item = ctx.inbox.publish({ id: `result:${entry.entryId}`, pluginId: 'routines', agentId: agent.id, kind: 'result', title: r.name, summary: i.message.slice(0, 200), actionable: false, quiet: true, href: `chat/${agent.id}?entry=${entry.entryId}` })
    const prev = this.reports.get(rt.runId)
    const rep: Report = { message: i.message, done: i.done || !!prev?.done, entryId: entry.entryId }
    let tail = ''
    if (i.notify) {
      if ('held' in extras) rep.note = 'Report held for quiet hours; no phone push'
      else {
        // Headline only: the report text stays in the app (E25).
        const res = await this.notifier.push(ctx, agent.id, { title: agent.name, message: `Report from ${r.name}`, click: `boathouse://chat/${agent.id}?entry=${entry.entryId}`, id: item.id })
        if (res !== 'sent') rep.note = res === 'failed' ? 'Report saved; phone push failed' : res === 'limited' ? 'Report saved; push limit reached' : res === 'held' ? 'Report saved; quiet hours, so it goes in the morning summary' : 'Report saved; phone notifications are not set up'
      }
      tail = rep.note ? ` (${rep.note})` : ' and sent to the phone'
    }
    this.reports.set(rt.runId, rep)
    return `Reported to the owner${tail}.${i.done ? ' Watch finished.' : ''}`
  }
}
