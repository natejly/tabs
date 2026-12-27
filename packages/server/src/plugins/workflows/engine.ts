import { AsyncLocalStorage } from 'node:async_hooks'
import { WORKFLOW_TERMINAL, type WorkflowBufferedSignal, type WorkflowJournalEntry, type WorkflowRun, type WorkflowRunStatus, type WorkflowRunView, type WorkflowSignalAddress, type WorkflowSignalResult, type WorkflowTriggerKind, type WorkflowWait } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { Pools } from './pools.js'
import { makeStore, none, some, type Opt, type WorkflowStore } from './store.js'

/** Knobs the tests turn; production values otherwise. */
export const tuning = {
  tickMs: 5000,
  /** Gaps before each retry of an `onEnd` handler: three retries after a normal end, four after a cancel (five tries in all). */
  endRetryMs: [1000, 5000, 30_000],
  cancelRetryMs: [5 * 60_000, 20 * 60_000, 80 * 60_000, 5 * 3_600_000],
  maxJournal: 1000,
  maxInputBytes: 100_000,
}

// ---- what a workflow file sees ----
export type StepType = 'string' | 'number' | 'boolean'
export interface AgentSpec {
  brief: string
  /** An approved project: the step runs as a coding session there instead of a Bot's thread (codestep.ts). It never gets Full access. */
  repo?: string
  /** Coding steps: the engine, or the Bot's usual one. */
  engine?: string
  /** Coding steps: its own git worktree (the default), or `none` for the project folder. */
  isolation?: 'worktree' | 'none'
  /** Coding steps: how long it must stay quiet, helpers and background work done, before its answer counts. */
  quiet?: Dur
  /** A Bot's name or id; the main Bot when left out. */
  bot?: string
  /** Typed values the Bot must hand back: `{ count: 'number' }` or `['count:number']`. */
  returns?: Record<string, StepType> | string[]
  /** `auto_accept_edits` (needs `workspace`) and `full_access` need the owner: a file that asks for one raises an owner card first. */
  mode?: 'ask' | 'read_only' | 'auto_accept_edits' | 'full_access'
  /** Absolute directory the step works in; Auto-accept edits waives approval only for files inside it. */
  workspace?: string
  /** Run the step on this linked computer (its name or id in Your computers): its host tools are pinned there. */
  environment?: string
  /** An issue address: its title and body reach the step as untrusted text. */
  issue?: string
  model?: string
  timeoutMin?: number
  /** Text from outside (earlier agents, the web). It is fenced as data and the turn starts tainted. */
  untrusted?: string
}
export interface AgentResult { summary: string; files: string[]; values: Record<string, string | number | boolean> }
export type Dur = number | string
export interface Retry { times: number; delay?: Dur; factor?: number }
export type Tried<T> = { ok: true; value: T } | { ok: false; error: string }
export interface EndInfo { status: WorkflowRunStatus; error?: string; output?: unknown }

export interface WorkflowApi {
  runId: string
  input: unknown
  /** Runs `fn` once per run: a replay returns the saved result. `step.try` returns `{ ok, value | error }` instead of failing the run. */
  step: { <T>(name: string, fn: () => T | Promise<T>, o?: { retry?: Retry }): Promise<T>; try<T>(name: string, fn: () => T | Promise<T>, o?: { retry?: Retry }): Promise<Tried<T>> }
  agent: { (name: string, spec: AgentSpec): Promise<AgentResult>; try(name: string, spec: AgentSpec): Promise<Tried<AgentResult>> }
  ask(name: string, q: { question: string; options?: string[]; timeout?: Dur }): Promise<string | null>
  /** Resolves with the value a signal carried (`null` on timeout). A signal sent before the wait is kept. */
  wait<T = unknown>(name: string, o?: { timeout?: Dur; /** Wake on a channel signal for this workflow (`signal({ workflow, channel }, v)`), not only on a signal addressed to this run. */ channel?: string }): Promise<T | null>
  /** Holds one of `limit` places in the named pool (shared by every run of every workflow) while `body` runs. `limit: 1` is a lock. A run that cannot get a place shows as queued, first come first served. */
  within<T>(pool: string, o: { limit: number }, body: () => T | Promise<T>): Promise<T>
  /** Inside a `step` or `onEnd` only. Wakes one wait; buffered (7 days unless `ttl`) when nothing waits yet. */
  signal(address: WorkflowSignalAddress, value?: unknown, o?: { ttl?: Dur }): WorkflowSignalResult
  /** Inside a `step` or `onEnd` only. Wakes every run waiting on `channel`; keeps nothing for later. Returns how many woke. */
  signalAll(address: { channel: string; workflow?: string }, value?: unknown): number
  /** Inside a `step` or `onEnd` only. Durable key-value state shared by all workflows. */
  store: WorkflowStore
  sleep(name: string, duration: Dur): Promise<void>
  invoke<T = unknown>(name: string, workflow: string, input?: unknown): Promise<T>
  title(text: string): void
  tags(...tags: string[]): void
  subject(text: string): void
  stop(reason?: string): never
  skip(reason?: string): never
  onEnd(fn: (info: EndInfo) => unknown): void
  Duration: { millis(n: number): number; seconds(n: number): number; minutes(n: number): number; hours(n: number): number; days(n: number): number }
  Schedule: { recurs(times: number): Retry; spaced(times: number, delay: Dur): Retry; exponential(times: number, delay: Dur, factor?: number): Retry }
  Schema: typeof z
  Option: { some<T>(v: T): Opt<T>; none: Opt<never>; isSome(o: { _tag: string }): boolean; getOrElse<T>(o: Opt<T>, d: T): T }
}
export interface WorkflowTriggers { every?: Dur; daily?: string; webhook?: boolean; issues?: boolean; pulls?: boolean }
export interface WorkflowDef { name: string; version: string; description?: string; /** What may start it by itself, once the owner switches it on (triggers.ts). */ triggers?: WorkflowTriggers; /** At most this many runs of the workflow at once (all versions); later ones queue. */ concurrency?: number; run(w: WorkflowApi, input: unknown): unknown }
export interface Resolver { resolve(name: string, version?: string): WorkflowDef | undefined; latest(name: string): WorkflowDef | undefined }

/** The Bot side of an agent step and the owner-facing card of an ask. */
export interface Host {
  runAgent(run: WorkflowRun, name: string, spec: AgentSpec, threadId: string | undefined, signal: AbortSignal, onThread: (id: string, agentId?: string) => void): Promise<AgentResult>
  /** Posts the question; returns the card id. */
  ask(run: WorkflowRun, name: string, q: { question: string; options: string[] }): string
  closeAsk(cardId: string | undefined, note: string): void
  /** Stops every agent turn this run has in flight. */
  halt(runId: string): void
}

/** Unwinds the body: the run is waiting and will be replayed when the wait ends. */
export class Suspend extends Error { constructor() { super('suspended') } }
/** The run was cancelled while a primitive was working. */
export class Aborted extends Error { constructor() { super('cancelled') } }
class EndRun extends Error { constructor(readonly status: 'stopped' | 'skipped', reason?: string) { super(reason ?? status) } }

const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }
export function dur(x: Dur | undefined, d = 0): number {
  if (x === undefined) return d
  if (typeof x === 'number') return Number.isFinite(x) && x >= 0 ? x : d
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)\s*$/i.exec(x)
  if (!m) throw new Error(`"${x}" is not a duration. Use milliseconds or text like "30s", "5m", "2h", "3d".`)
  return Number(m[1]) * UNITS[m[2]!.toLowerCase()]!
}
export const cmpVersion = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true })
const terminal = (s: WorkflowRunStatus): boolean => WORKFLOW_TERMINAL.includes(s)
/** What a replay returns must equal what the first run returned, so both go through JSON. */
const norm = <T>(v: T): T => (v === undefined ? null : JSON.parse(JSON.stringify(v))) as T
const NAME = /^[^\n\r|]{1,100}$/
const POOL = /^[A-Za-z0-9][\w.:-]{0,63}$/
/** Marks code running inside a step or an onEnd handler: the only place `store` and `signal` may be called. */
const inStep = new AsyncLocalStorage<true>()
/** The pools the current code is already inside: asking for one of them again would wait for itself. */
const poolChain = new AsyncLocalStorage<string[]>()
export const SIGNAL_TTL_MS = 7 * 86_400_000
const sleepFor = (ms: number, signal: AbortSignal): Promise<void> => new Promise((res, rej) => {
  if (signal.aborted) return rej(new Aborted())
  const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); res() }, ms)
  const onAbort = () => { clearTimeout(t); rej(new Aborted()) }
  signal.addEventListener('abort', onAbort, { once: true })
})

export class Engine {
  private live = new Map<string, AbortController>()
  private again = new Set<string>()
  private ending = new Set<string>()
  private pools = new Pools()
  private hydrated = false
  constructor(readonly ctx: Ctx, readonly host: Host, readonly defs: Resolver, readonly enabled: () => boolean) {}

  private runs = () => this.ctx.store<WorkflowRun>('workflow_runs')
  private signals = () => this.ctx.store<WorkflowBufferedSignal>('workflow_signals')
  private journalStore = () => this.ctx.store<WorkflowJournalEntry>('workflow_journal')
  get = (id: string): WorkflowRun | undefined => this.runs().get(id)
  list = (): WorkflowRun[] => this.runs().list()
  journal(runId: string): WorkflowJournalEntry[] {
    const p = `${runId}|`
    return (this.ctx.db.prepare('SELECT data FROM workflow_journal WHERE substr(id,1,?)=? ORDER BY rowid').all(p.length, p) as { data: string }[]).map((r) => JSON.parse(r.data) as WorkflowJournalEntry)
  }
  /** Threads of agent steps that have no result yet: their runs ask for them again after a restart. */
  openThreads = (): string[] => this.list().filter((r) => !terminal(r.status)).flatMap((r) => this.journal(r.id)).flatMap((e) => (e.kind === 'agent' && e.state === 'started' && e.data?.threadId ? [e.data.threadId] : []))
  private entry = (runId: string, name: string): WorkflowJournalEntry | undefined => this.journalStore().get(`${runId}|${name}`)
  private put(runId: string, name: string, kind: WorkflowJournalEntry['kind'], state: WorkflowJournalEntry['state'], o: { value?: unknown; error?: string; data?: WorkflowJournalEntry['data'] } = {}): void {
    const id = `${runId}|${name}`
    if (!this.entry(runId, name) && this.journal(runId).length >= tuning.maxJournal) throw new Error(`A run keeps at most ${tuning.maxJournal} journal entries.`)
    this.journalStore().put({ id, runId, name, kind, state, at: Date.now(), ...(o.value !== undefined ? { value: o.value } : {}), ...(o.error ? { error: o.error } : {}), ...(o.data ? { data: o.data } : {}) })
  }
  view = (id: string): WorkflowRunView => { const r = this.get(id); if (!r) throw new HttpError(404, 'No such workflow run'); return { ...r, journal: this.journal(id) } }
  /** Read-modify-write on the stored run, so concurrent primitives never overwrite each other with a stale copy. */
  patch(id: string, fn: (r: WorkflowRun) => void): WorkflowRun {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such workflow run')
    fn(r)
    r.updatedAt = Date.now()
    this.runs().put(r)
    this.ctx.hub.publish('workflows', r)
    return r
  }

  // ---- starting and finishing ----
  start(workflow: string, input: unknown, o: { version?: string; parentId?: string; defer?: boolean; key?: string; trigger?: WorkflowTriggerKind } = {}): WorkflowRun {
    if (!this.enabled()) throw new HttpError(409, 'Workflows are off. Turn them on in Settings > Labs.')
    // The same key for the same workflow is the same start (a double click, a delivery sent twice).
    const same = o.key ? this.list().find((r) => r.workflow === workflow && r.key === o.key) : undefined
    if (same) return same
    const def = o.version ? this.defs.resolve(workflow, o.version) : this.defs.latest(workflow)
    if (!def) throw new HttpError(404, `No workflow "${workflow}"${o.version ? ` version ${o.version}` : ''} is loaded.`)
    const body = JSON.stringify(input ?? null)
    if (body.length > tuning.maxInputBytes) throw new HttpError(400, 'The input is too large.')
    const now = Date.now()
    const run: WorkflowRun = { id: uid(), workflow: def.name, version: def.version, ...(input !== undefined ? { input: JSON.parse(body) } : {}), status: 'running', tags: [], ...(o.parentId ? { parentId: o.parentId } : {}), ...(o.key ? { key: o.key } : {}), ...(o.trigger ? { trigger: o.trigger } : {}), startedAt: now, updatedAt: now }
    this.runs().put(run)
    this.ctx.hub.publish('workflows', run)
    if (!o.defer) void this.execute(run.id)
    return run
  }

  private finish(id: string, status: WorkflowRunStatus, o: { output?: unknown; error?: string }, ends?: Array<(i: EndInfo) => unknown>): void {
    this.releaseRun(id, true)
    const run = this.patch(id, (r) => { r.status = status; r.endedAt = Date.now(); delete r.waiting; if (o.output !== undefined) r.output = norm(o.output); if (o.error) r.error = o.error.slice(0, 500) })
    if (run.parentId) void this.execute(run.parentId)
    void this.runEnds(id, ends)
  }

  // ---- running ----
  async execute(id: string): Promise<void> {
    if (this.live.has(id)) { this.again.add(id); return }
    const run = this.get(id)
    if (!run || terminal(run.status)) return
    if (!this.enabled()) { this.releaseRun(id, false); if (run.status !== 'paused') this.patch(id, (r) => { r.status = 'paused' }); return }
    const def = this.defs.resolve(run.workflow, run.version)
    if (!def) { this.releaseRun(id, false); this.patch(id, (r) => { r.status = 'paused'; r.error = `Workflow "${r.workflow}" version ${r.version} is not loaded. The run resumes when a file defines it.` }); return }
    if (def.concurrency) {
      const key = `@pool:${run.workflow}`
      if (!this.acquire(id, run.workflow, key, def.concurrency, true)) { this.patch(id, (r) => { r.status = 'waiting'; r.waiting = { kind: 'queue', name: key, pool: r.workflow, ahead: this.pools.ahead(r.workflow, id, key) }; delete r.error }); return }
    }
    const ac = new AbortController()
    this.live.set(id, ac)
    const ends: Array<(i: EndInfo) => unknown> = []
    try {
      this.patch(id, (r) => { r.status = 'running'; delete r.waiting; delete r.error })
      const out = await def.run(this.api(this.get(id)!, ac, ends, false), run.input)
      if (this.get(id)?.status === 'running') this.finish(id, 'done', { output: out }, ends)
    } catch (e) {
      if (e instanceof Suspend || e instanceof Aborted || ac.signal.aborted) { /* waiting, or cancelled: the state is already recorded */ }
      else if (e instanceof EndRun) this.finish(id, e.status, { error: e.message }, ends)
      else this.finish(id, 'failed', { error: errMsg(e) }, ends)
    } finally {
      this.live.delete(id)
      if (this.again.delete(id)) void this.execute(id)
    }
  }

  /** Runs that were mid-flight, asleep past their time, or paused: pick each up from its journal. */
  async tick(): Promise<void> {
    this.hydrate()
    const now = Date.now()
    for (const r of this.list()) {
      if (terminal(r.status)) { if (r.end && !r.end.done && r.end.nextAt !== undefined && r.end.nextAt <= now) void this.runEnds(r.id); continue }
      if (!this.enabled()) { this.releaseRun(r.id, false); if (r.status !== 'paused') this.patch(r.id, (x) => { x.status = 'paused' }); continue }
      if (this.live.has(r.id)) continue
      const w = r.waiting
      if (w?.wakeAt !== undefined && w.wakeAt > now) continue
      if ((w?.kind === 'ask' || w?.kind === 'wait') && w.wakeAt !== undefined) { this.close(r.id, w, null); this.put(r.id, w.name, w.kind, 'ok', {}) }
      if (r.status === 'waiting' && w?.kind !== 'sleep' && w?.wakeAt === undefined) continue // asks, waits and queued runs only move on an answer, a signal or a free place
      if (r.status === 'sleeping' && w?.wakeAt === undefined) continue
      void this.execute(r.id)
    }
  }
  private close(id: string, w: WorkflowWait, _v: unknown): void { if (w.kind === 'ask') this.host.closeAsk(w.cardId, 'Timed out') }

  // ---- owner and API actions ----
  cancel(id: string, why = 'Cancelled'): WorkflowRun {
    const run = this.get(id)
    if (!run) throw new HttpError(404, 'No such workflow run')
    if (terminal(run.status)) return run
    if (run.waiting?.kind === 'ask') this.host.closeAsk(run.waiting.cardId, why)
    this.live.get(id)?.abort()
    this.host.halt(id)
    this.releaseRun(id, true) // the whole-run place stays until onEnd is done
    for (const c of this.list()) if (c.parentId === id) this.cancel(c.id, 'The parent run was cancelled')
    this.patch(id, (r) => { r.status = 'cancelled'; r.endedAt = Date.now(); delete r.waiting; r.error = why })
    void this.runEnds(id)
    return this.get(id)!
  }
  /** A failed or paused run goes again from its journal; finished steps are not repeated. */
  resume(id: string): WorkflowRun {
    const run = this.get(id)
    if (!run) throw new HttpError(404, 'No such workflow run')
    if (run.status !== 'failed' && run.status !== 'paused') throw new HttpError(409, `A ${run.status} run cannot be resumed.`)
    this.patch(id, (r) => { r.status = 'running'; delete r.endedAt; delete r.error; delete r.end })
    void this.execute(id)
    return this.get(id)!
  }
  /** A signal for `name`. One that arrives before the run reaches its `wait` is kept in the journal. */
  signal(id: string, name: string, value: unknown): WorkflowRun {
    const run = this.get(id)
    if (!run) throw new HttpError(404, 'No such workflow run')
    if (terminal(run.status)) throw new HttpError(409, `The run is ${run.status}.`)
    if (name.startsWith('@pool:')) throw new HttpError(409, 'A queue step cannot be signalled.')
    const e = this.entry(id, name)
    if (e?.state === 'ok') throw new HttpError(409, `"${name}" already got its signal.`)
    this.put(id, name, 'wait', 'ok', { value: norm(value) })
    if (run.waiting?.kind === 'wait' && run.waiting.name === name) void this.execute(id)
    return this.get(id)!
  }
  /** The owner's answer to an ask (`null` withdraws it). */
  answer(id: string, name: string, choice: string | null, reason?: string): WorkflowRun {
    const run = this.get(id)
    if (!run) throw new HttpError(404, 'No such workflow run')
    const w = run.waiting
    if (!w || w.kind !== 'ask' || w.name !== name) throw new HttpError(409, 'That question is not open.')
    if (choice !== null && w.options?.length && !w.options.includes(choice)) throw new HttpError(400, `Choose one of: ${w.options.join(', ')}.`)
    const why = reason?.trim().slice(0, 500)
    this.put(id, name, 'ask', 'ok', { value: choice, ...(why ? { data: { reason: why } } : {}) }) // the workflow reads the choice; the reason is for the run log
    this.host.closeAsk(w.cardId, choice === null ? 'You withdrew the question' : `You answered: ${choice}${why ? ` (${why})` : ''}`)
    void this.execute(id)
    return this.get(id)!
  }

  // ---- signals (P83) ----
  /** Runs waiting on `channel` (of one workflow, or any), longest waiting first. */
  private channelWaiters(workflow: string | undefined, channel: string): WorkflowRun[] {
    return this.list().filter((r) => !terminal(r.status) && r.waiting?.kind === 'wait' && r.waiting.channel === channel && (!workflow || r.workflow === workflow)).sort((a, b) => a.updatedAt - b.updatedAt)
  }
  /** One signal for one wait, by run and wait name or by workflow and channel. `buffered` means no wait took it yet. */
  send(address: WorkflowSignalAddress, value: unknown, o: { ttl?: Dur } = {}): WorkflowSignalResult {
    if ('runId' in address) {
      if (typeof address.wait !== 'string' || !address.wait) throw new HttpError(400, 'A signal to a run names the wait.')
      if (address.wait.startsWith('@pool:')) throw new HttpError(409, 'A queue step cannot be signalled.')
      const run = this.get(address.runId)
      if (!run) throw new HttpError(404, 'No such workflow run')
      const open = run.waiting?.kind === 'wait' && run.waiting.name === address.wait
      this.signal(address.runId, address.wait, value)
      return open ? 'delivered' : 'buffered'
    }
    if (typeof address.workflow !== 'string' || !address.workflow || typeof address.channel !== 'string' || !address.channel) throw new HttpError(400, 'A channel signal names the workflow and the channel.')
    const first = this.channelWaiters(address.workflow, address.channel)[0]
    if (first) { this.signal(first.id, first.waiting!.name, value); return 'delivered' }
    const now = Date.now(), ttl = Math.min(dur(o.ttl, SIGNAL_TTL_MS), 30 * 86_400_000)
    const body = JSON.stringify(value === undefined ? null : value)
    if (body.length > tuning.maxInputBytes) throw new HttpError(400, 'The signal value is too large.')
    for (const s of this.signals().list()) if (s.expiresAt <= now) this.signals().del(s.id)
    if (this.signals().list().length >= 1000) throw new HttpError(409, 'Too many buffered signals.')
    this.signals().put({ id: uid(), workflow: address.workflow, channel: address.channel, value: JSON.parse(body), at: now, expiresAt: now + ttl })
    return 'buffered'
  }
  /** Wakes every run waiting on the channel now. Keeps nothing for later arrivals. */
  signalAll(address: { channel: string; workflow?: string }, value?: unknown): number {
    if (typeof address?.channel !== 'string' || !address.channel) throw new HttpError(400, 'signalAll names the channel.')
    let n = 0
    for (const r of this.channelWaiters(address.workflow, address.channel)) { this.signal(r.id, r.waiting!.name, value); n++ }
    return n
  }
  /** The oldest unexpired buffered signal for this workflow and channel, taken out of the buffer. */
  private takeBuffered(workflow: string, channel: string): WorkflowBufferedSignal | undefined {
    const now = Date.now()
    let hit: WorkflowBufferedSignal | undefined
    for (const s of this.signals().list()) {
      if (s.expiresAt <= now) { this.signals().del(s.id); continue }
      if (!hit && s.workflow === workflow && s.channel === channel) hit = s
    }
    if (hit) this.signals().del(hit.id)
    return hit
  }
  /** Buffered signals still waiting for a wait (owner view). */
  buffered = (): WorkflowBufferedSignal[] => { const now = Date.now(); return this.signals().list().filter((s) => s.expiresAt > now) }

  // ---- concurrency pools (P83) ----
  /** After a restart the pools are rebuilt from the journal's queue entries: holders first, then the queue in its old order. */
  private hydrate(): void {
    if (this.hydrated) return
    this.hydrated = true
    const rows: Array<{ run: WorkflowRun; e: WorkflowJournalEntry }> = []
    for (const run of this.list()) {
      if (terminal(run.status) && (!run.end || run.end.done)) continue
      for (const e of this.journal(run.id)) if (e.kind === 'queue' && e.state === 'started' && e.data?.pool) rows.push({ run, e })
    }
    rows.sort((a, b) => a.e.at - b.e.at)
    for (const { run, e } of rows) {
      const d = e.data!, p = { runId: run.id, key: e.name, limit: d.limit ?? 1, runLevel: !!d.runLevel }
      if (d.held) this.pools.add(d.pool!, p); else this.pools.request(d.pool!, p, !!d.resumed)
    }
    for (const pool of this.pools.names()) this.pump(pool)
  }
  private mark(p: { runId: string; key: string; limit: number; runLevel: boolean }, pool: string, held: boolean, resumed = false): void {
    this.put(p.runId, p.key, 'queue', 'started', { data: { pool, limit: p.limit, held, ...(resumed ? { resumed } : {}), ...(p.runLevel ? { runLevel: true } : {}) } })
  }
  /** True when the run holds the place now; false when it joined the queue (the caller suspends). */
  private acquire(runId: string, pool: string, key: string, limit: number, runLevel: boolean): boolean {
    this.hydrate()
    if (this.pools.holding(pool, runId, key)) return true
    const e = this.entry(runId, key)
    const front = !!e?.data?.resumed // held a place before a pause or failure: re-takes it ahead of the queue
    const place = { runId, key, limit, runLevel }
    if (this.pools.request(pool, place, front) === 'granted') { this.mark(place, pool, true); return true }
    if (!e || e.data?.held !== false) this.mark(place, pool, false, front)
    this.refreshAhead(pool)
    return false
  }
  private release(pool: string, runId: string, key: string): void { this.pools.release(pool, runId, key); this.pump(pool) }
  /** Gives back what a run holds and takes it out of every queue. A paused or cancelled run gives its places back at once; the whole-run place waits for onEnd (`keepRunLevel`). */
  private releaseRun(runId: string, keepRunLevel: boolean): void {
    this.hydrate()
    const { held, waiting } = this.pools.drop(runId, keepRunLevel)
    for (const h of held) this.mark(h, h.pool, false, true)
    for (const pool of new Set([...held, ...waiting].map((x) => x.pool))) this.pump(pool)
  }
  /** Hands free places to the head of the queue (first come, first served) and wakes those runs. */
  private pump(pool: string): void {
    for (const p of this.pools.grant(pool)) { this.mark(p, pool, true); void this.execute(p.runId) }
    this.refreshAhead(pool)
  }
  private refreshAhead(pool: string): void {
    this.pools.queue(pool).forEach((q, i) => {
      const r = this.get(q.runId)
      if (r?.waiting?.kind === 'queue' && r.waiting.pool === pool && r.waiting.ahead !== i) this.patch(q.runId, (x) => { if (x.waiting) x.waiting.ahead = i })
    })
  }

  // ---- onEnd cleanup ----
  /** A cleanup replay: the body runs against the journal only, to find the handlers it registered. */
  private async capture(run: WorkflowRun): Promise<Array<(i: EndInfo) => unknown>> {
    const ends: Array<(i: EndInfo) => unknown> = []
    const def = this.defs.resolve(run.workflow, run.version)
    if (!def) return ends
    try { await def.run(this.api(run, new AbortController(), ends, true), run.input) } catch { /* it stops where the journal ends: the handlers registered so far are what we want */ }
    return ends
  }
  private async runEnds(id: string, given?: Array<(i: EndInfo) => unknown>): Promise<void> {
    if (this.ending.has(id)) return
    this.ending.add(id)
    try {
      let run = this.get(id)
      if (!run || run.end?.done) return
      const handlers = given ?? await this.capture(run)
      run = this.get(id)!
      if (!handlers.length) { this.patch(id, (r) => { r.end = { tries: r.end?.tries ?? 0, ran: 0, done: true } }); return }
      const info: EndInfo = { status: run.status, ...(run.error ? { error: run.error } : {}), ...(run.output !== undefined ? { output: run.output } : {}) }
      let ran = run.end?.ran ?? 0, failed = false
      const ordered = [...handlers].reverse() // last registered cleans up first
      for (; ran < ordered.length; ran++) {
        try { await ordered[ran]!(info) } catch (e) { failed = true; log.error('plugin', `[workflows] onEnd of ${id} failed: ${errMsg(e)}`); break }
      }
      const tries = (run.end?.tries ?? 0) + 1
      const gaps = run.status === 'cancelled' ? tuning.cancelRetryMs : tuning.endRetryMs
      this.patch(id, (r) => { r.end = !failed ? { tries, ran, done: true } : tries - 1 < gaps.length ? { tries, ran, nextAt: Date.now() + gaps[tries - 1]! } : { tries, ran, done: true } })
    } finally { this.ending.delete(id); if (this.get(id)?.end?.done) this.releaseRun(id, false) }
  }

  // ---- the primitives ----
  private api(run: WorkflowRun, ac: AbortController, ends: Array<(i: EndInfo) => unknown>, cleanup: boolean): WorkflowApi {
    const id = run.id, used = new Set<string>(), poolCalls = new Map<string, number>()
    const claim = (name: string): void => {
      if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`Step name "${String(name).slice(0, 40)}" is not allowed: use 1 to 100 characters, no line breaks or |.`)
      if (name.startsWith('@pool:')) throw new Error('Names starting with @pool: are reserved for pool queue steps.')
      if (used.has(name)) throw new Error(`Step name "${name}" is used twice in this run. Names are journal keys and must be unique.`)
      used.add(name)
    }
    const alive = (): void => { if (ac.signal.aborted) throw new Aborted() }
    const wait = (w: WorkflowWait, status: 'waiting' | 'sleeping'): never => {
      if (!cleanup) this.patch(id, (r) => { if (!terminal(r.status)) { r.status = status; r.waiting = w } })
      throw new Suspend()
    }
    const retryOf = (r: Retry | undefined): { n: number; ms: number; f: number } => ({ n: Math.max(0, Math.min(10, Math.floor(r?.times ?? 0))), ms: dur(r?.delay, 0), f: r?.factor ?? 1 })

    const stepImpl = async <T>(name: string, fn: () => T | Promise<T>, o: { retry?: Retry } | undefined, tryMode: boolean): Promise<unknown> => {
      claim(name); alive()
      const e = this.entry(id, name)
      if (e?.state === 'ok') return tryMode ? { ok: true, value: e.value } : e.value
      if (e?.state === 'error') { if (tryMode) return { ok: false, error: e.error ?? 'failed' }; throw new Error(e.error) }
      if (cleanup) throw new Suspend()
      const rt = retryOf(o?.retry)
      let last: unknown
      for (let i = 0; i <= rt.n; i++) {
        alive()
        try {
          const v = norm(await inStep.run(true, async () => fn()))
          this.put(id, name, 'step', 'ok', { value: v })
          return tryMode ? { ok: true, value: v } : v
        } catch (err) {
          if (err instanceof Suspend || err instanceof EndRun || err instanceof Aborted) throw err
          last = err
          if (i < rt.n) await sleepFor(rt.ms * rt.f ** i, ac.signal)
        }
      }
      alive()
      if (tryMode) { this.put(id, name, 'step', 'error', { error: errMsg(last).slice(0, 500) }); return { ok: false, error: errMsg(last).slice(0, 500) } }
      throw last
    }
    const agentImpl = async (name: string, spec: AgentSpec, tryMode: boolean): Promise<unknown> => {
      claim(name); alive()
      if (!spec || typeof spec.brief !== 'string' || !spec.brief.trim()) throw new Error(`agent "${name}" needs a brief.`)
      const e = this.entry(id, name)
      if (e?.state === 'ok') return tryMode ? { ok: true, value: e.value } : e.value
      if (e?.state === 'error') { if (tryMode) return { ok: false, error: e.error ?? 'failed' }; throw new Error(e.error) }
      if (cleanup) throw new Suspend()
      this.patch(id, (r) => { r.waiting = { kind: 'agent', name } })
      try {
        const v = norm(await this.host.runAgent(this.get(id)!, name, spec, e?.data?.threadId, ac.signal, (threadId, agentId) => this.put(id, name, 'agent', 'started', { data: { threadId, ...(agentId ? { agentId } : {}) } })))
        alive()
        this.put(id, name, 'agent', 'ok', { value: v, data: this.entry(id, name)?.data }) // kept: the finished step still opens its thread
        this.patch(id, (r) => { if (r.waiting?.kind === 'agent' && r.waiting.name === name) delete r.waiting })
        return tryMode ? { ok: true, value: v } : v
      } catch (err) {
        if (err instanceof Suspend || err instanceof EndRun || err instanceof Aborted || ac.signal.aborted) throw err
        if (tryMode) { this.put(id, name, 'agent', 'error', { error: errMsg(err).slice(0, 500) }); return { ok: false, error: errMsg(err).slice(0, 500) } }
        throw err
      }
    }

    const step = Object.assign((name: string, fn: () => unknown, o?: { retry?: Retry }) => stepImpl(name, fn, o, false), { try: (name: string, fn: () => unknown, o?: { retry?: Retry }) => stepImpl(name, fn, o, true) }) as unknown as WorkflowApi['step']
    const agent = Object.assign((name: string, spec: AgentSpec) => agentImpl(name, spec, false), { try: (name: string, spec: AgentSpec) => agentImpl(name, spec, true) }) as unknown as WorkflowApi['agent']

    const w = {
      runId: id,
      input: run.input,
      step, agent,
      async ask(name, q) {
        claim(name); alive()
        const e = this.entry(id, name)
        if (e?.state === 'ok') return (e.value ?? null) as string | null
        if (cleanup) throw new Suspend()
        if (!q || typeof q.question !== 'string' || !q.question.trim()) throw new Error(`ask "${name}" needs a question.`)
        const options = (q.options ?? []).map(String).slice(0, 12)
        const cur = this.get(id)!
        const cardId = cur.waiting?.kind === 'ask' && cur.waiting.name === name && cur.waiting.cardId ? cur.waiting.cardId : this.host.ask(cur, name, { question: q.question.slice(0, 500), options })
        const wake = q.timeout !== undefined ? (cur.waiting?.name === name && cur.waiting.wakeAt ? cur.waiting.wakeAt : Date.now() + dur(q.timeout)) : undefined
        return wait({ kind: 'ask', name, text: q.question.slice(0, 500), options, cardId, ...(wake ? { wakeAt: wake } : {}) }, 'waiting')
      },
      async wait(name, o) {
        claim(name); alive()
        const e = this.entry(id, name)
        if (e?.state === 'ok') return (e.value ?? null) as never
        if (cleanup) throw new Suspend()
        const channel = o?.channel
        if (channel !== undefined && (typeof channel !== 'string' || !POOL.test(channel))) throw new Error(`wait "${name}": channel must be 1 to 64 letters, digits, . : - or _.`)
        if (channel) {
          const early = this.takeBuffered(run.workflow, channel) // a signal sent before this wait opened
          if (early) { this.put(id, name, 'wait', 'ok', { value: early.value }); return (early.value ?? null) as never }
        }
        const cur = this.get(id)!
        const wake = o?.timeout !== undefined ? (cur.waiting?.name === name && cur.waiting.wakeAt ? cur.waiting.wakeAt : Date.now() + dur(o.timeout)) : undefined
        return wait({ kind: 'wait', name, ...(channel ? { channel } : {}), ...(wake ? { wakeAt: wake } : {}) }, 'waiting')
      },
      async within(pool, o, fn) {
        if (typeof pool !== 'string' || !POOL.test(pool)) throw new Error(`within: pool name "${String(pool).slice(0, 40)}" must be 1 to 64 letters, digits, . : - or _.`)
        const limit = o?.limit
        if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 1000) throw new Error(`within("${pool}"): limit must be a whole number from 1 to 1000.`)
        if (typeof fn !== 'function') throw new Error(`within("${pool}") needs a function to run.`)
        if (cleanup) return fn() // the cleanup replay only finds handlers: no places are taken
        alive()
        const chain = poolChain.getStore() ?? []
        if (chain.includes(pool) || (pool === run.workflow && this.defs.resolve(run.workflow, run.version)?.concurrency)) throw new Error(`within("${pool}") is inside that same pool (or the workflow's own concurrency pool): the run would wait for itself.`)
        const n = (poolCalls.get(pool) ?? 0) + 1
        poolCalls.set(pool, n)
        const key = `@pool:${pool}${n > 1 ? `#${n}` : ''}`
        const done = this.entry(id, key)?.state === 'ok' // the body finished in an earlier replay: its steps replay from the journal
        if (!done && !this.acquire(id, pool, key, limit as number, false)) return wait({ kind: 'queue', name: key, pool, ahead: this.pools.ahead(pool, id, key) }, 'waiting')
        try {
          const v = await poolChain.run([...chain, pool], async () => fn())
          if (!done) { this.put(id, key, 'queue', 'ok', { data: { pool, limit: limit as number } }); this.release(pool, id, key) }
          return v
        } catch (err) {
          if (err instanceof Suspend) throw err // asleep inside the section: the place stays held
          if (!done) { this.release(pool, id, key); this.journalStore().del(`${id}|${key}`) } // a failed section goes back in the queue when the run resumes
          throw err
        }
      },
      signal: (address, value, o) => this.send(address, value, o),
      signalAll: (address, value) => this.signalAll(address, value),
      store: makeStore(this.ctx, () => { if (!inStep.getStore()) throw new Error('store and signal calls belong inside a step or onEnd: the body replays, so a call outside a step would repeat.') }),
      async sleep(name, d) {
        claim(name); alive()
        const e = this.entry(id, name)
        if (e?.state === 'ok') return
        if (cleanup) throw new Suspend()
        const wakeAt = e?.data?.wakeAt ?? Date.now() + dur(d)
        if (!e) this.put(id, name, 'sleep', 'started', { data: { wakeAt } })
        if (Date.now() >= wakeAt) { this.put(id, name, 'sleep', 'ok', { data: { wakeAt } }); return }
        return wait({ kind: 'sleep', name, wakeAt }, 'sleeping')
      },
      async invoke(name, workflow, input) {
        claim(name); alive()
        const e = this.entry(id, name)
        if (e?.state === 'ok') return e.value as never
        if (e?.state === 'error') throw new Error(e.error)
        if (cleanup) throw new Suspend()
        let childId = e?.data?.childId
        if (!childId) {
          const child = this.start(workflow, input, { parentId: id, defer: true, ...(run.trigger ? { trigger: run.trigger } : {}) }) // outside input stays outside input in a child
          childId = child.id
          this.put(id, name, 'invoke', 'started', { data: { childId } })
          void this.execute(childId)
        }
        const child = this.get(childId)
        if (child?.status === 'done') { this.put(id, name, 'invoke', 'ok', { value: norm(child.output), data: { childId } }); return norm(child.output) as never }
        if (child && terminal(child.status)) { const msg = `Child run ${child.workflow} ${child.status}${child.error ? `: ${child.error}` : ''}`; this.put(id, name, 'invoke', 'error', { error: msg, data: { childId } }); throw new Error(msg) }
        return wait({ kind: 'invoke', name, childId }, 'waiting')
      },
      title: (t) => { if (!cleanup) this.patch(id, (r) => { r.title = String(t).slice(0, 120) }) },
      tags: (...t) => { if (!cleanup) this.patch(id, (r) => { r.tags = [...new Set(t.map((x) => String(x).slice(0, 40)).filter(Boolean))].slice(0, 12) }) },
      subject: (t) => { if (!cleanup) this.patch(id, (r) => { r.subject = String(t).slice(0, 200) }) },
      stop: (reason) => { throw new EndRun('stopped', reason) },
      skip: (reason) => { throw new EndRun('skipped', reason) },
      onEnd: (fn) => { if (typeof fn === 'function') ends.push((i) => inStep.run(true, () => fn(i))) },
      Duration: { millis: (n) => n, seconds: (n) => n * 1000, minutes: (n) => n * 60_000, hours: (n) => n * 3_600_000, days: (n) => n * 86_400_000 },
      Schedule: { recurs: (times) => ({ times }), spaced: (times, delay) => ({ times, delay }), exponential: (times, delay, factor = 2) => ({ times, delay, factor }) },
      Schema: z,
      Option: { some, none, isSome: (o) => o._tag === 'Some', getOrElse: (o, d) => (o._tag === 'Some' ? (o as unknown as { value: never }).value : d) },
    } satisfies Partial<WorkflowApi> & ThisType<Engine>
    // the methods above use `this` for the engine; bind them
    for (const k of ['ask', 'wait', 'sleep', 'invoke', 'within'] as const) (w as Record<string, unknown>)[k] = (w[k] as (...a: never[]) => unknown).bind(this)
    return w as unknown as WorkflowApi
  }
}
