import { WORKFLOW_TERMINAL, type WorkflowJournalEntry, type WorkflowRun, type WorkflowRunStatus, type WorkflowRunView, type WorkflowWait } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg, HttpError, uid } from '../../util.js'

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
  /** A Bot's name or id; the main Bot when left out. */
  bot?: string
  /** Typed values the Bot must hand back: `{ count: 'number' }` or `['count:number']`. */
  returns?: Record<string, StepType> | string[]
  mode?: 'ask' | 'read_only'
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
  wait<T = unknown>(name: string, o?: { timeout?: Dur }): Promise<T | null>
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
  Option: { some<T>(v: T): { _tag: 'Some'; value: T }; none: { _tag: 'None' }; isSome(o: { _tag: string }): boolean; getOrElse<T>(o: { _tag: string; value?: T }, d: T): T }
}
export interface WorkflowDef { name: string; version: string; description?: string; run(w: WorkflowApi, input: unknown): unknown }
export interface Resolver { resolve(name: string, version?: string): WorkflowDef | undefined; latest(name: string): WorkflowDef | undefined }

/** The Bot side of an agent step and the owner-facing card of an ask. */
export interface Host {
  runAgent(run: WorkflowRun, name: string, spec: AgentSpec, threadId: string | undefined, signal: AbortSignal, onThread: (id: string) => void): Promise<AgentResult>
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
  constructor(readonly ctx: Ctx, readonly host: Host, readonly defs: Resolver, readonly enabled: () => boolean) {}

  private runs = () => this.ctx.store<WorkflowRun>('workflow_runs')
  private journalStore = () => this.ctx.store<WorkflowJournalEntry>('workflow_journal')
  get = (id: string): WorkflowRun | undefined => this.runs().get(id)
  list = (): WorkflowRun[] => this.runs().list()
  journal(runId: string): WorkflowJournalEntry[] {
    const p = `${runId}|`
    return (this.ctx.db.prepare('SELECT data FROM workflow_journal WHERE substr(id,1,?)=? ORDER BY rowid').all(p.length, p) as { data: string }[]).map((r) => JSON.parse(r.data) as WorkflowJournalEntry)
  }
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
  start(workflow: string, input: unknown, o: { version?: string; parentId?: string; defer?: boolean } = {}): WorkflowRun {
    if (!this.enabled()) throw new HttpError(409, 'Workflows are off. Turn them on in Settings > Labs.')
    const def = o.version ? this.defs.resolve(workflow, o.version) : this.defs.latest(workflow)
    if (!def) throw new HttpError(404, `No workflow "${workflow}"${o.version ? ` version ${o.version}` : ''} is loaded.`)
    const body = JSON.stringify(input ?? null)
    if (body.length > tuning.maxInputBytes) throw new HttpError(400, 'The input is too large.')
    const now = Date.now()
    const run: WorkflowRun = { id: uid(), workflow: def.name, version: def.version, ...(input !== undefined ? { input: JSON.parse(body) } : {}), status: 'running', tags: [], ...(o.parentId ? { parentId: o.parentId } : {}), startedAt: now, updatedAt: now }
    this.runs().put(run)
    this.ctx.hub.publish('workflows', run)
    if (!o.defer) void this.execute(run.id)
    return run
  }

  private finish(id: string, status: WorkflowRunStatus, o: { output?: unknown; error?: string }, ends?: Array<(i: EndInfo) => unknown>): void {
    const run = this.patch(id, (r) => { r.status = status; r.endedAt = Date.now(); delete r.waiting; if (o.output !== undefined) r.output = norm(o.output); if (o.error) r.error = o.error.slice(0, 500) })
    if (run.parentId) void this.execute(run.parentId)
    void this.runEnds(id, ends)
  }

  // ---- running ----
  async execute(id: string): Promise<void> {
    if (this.live.has(id)) { this.again.add(id); return }
    const run = this.get(id)
    if (!run || terminal(run.status)) return
    if (!this.enabled()) { if (run.status !== 'paused') this.patch(id, (r) => { r.status = 'paused' }); return }
    const def = this.defs.resolve(run.workflow, run.version)
    if (!def) { this.patch(id, (r) => { r.status = 'paused'; r.error = `Workflow "${r.workflow}" version ${r.version} is not loaded. The run resumes when a file defines it.` }); return }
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
    const now = Date.now()
    for (const r of this.list()) {
      if (terminal(r.status)) { if (r.end && !r.end.done && r.end.nextAt !== undefined && r.end.nextAt <= now) void this.runEnds(r.id); continue }
      if (!this.enabled()) { if (r.status !== 'paused') this.patch(r.id, (x) => { x.status = 'paused' }); continue }
      if (this.live.has(r.id)) continue
      const w = r.waiting
      if (w?.wakeAt !== undefined && w.wakeAt > now) continue
      if ((w?.kind === 'ask' || w?.kind === 'wait') && w.wakeAt !== undefined) { this.close(r.id, w, null); this.put(r.id, w.name, w.kind, 'ok', {}) }
      if (r.status === 'waiting' && w?.kind !== 'sleep' && w?.wakeAt === undefined) continue // asks and waits only move on an answer or signal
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
    const e = this.entry(id, name)
    if (e?.state === 'ok') throw new HttpError(409, `"${name}" already got its signal.`)
    this.put(id, name, 'wait', 'ok', { value: norm(value) })
    if (run.waiting?.kind === 'wait' && run.waiting.name === name) void this.execute(id)
    return this.get(id)!
  }
  /** The owner's answer to an ask (`null` withdraws it). */
  answer(id: string, name: string, choice: string | null): WorkflowRun {
    const run = this.get(id)
    if (!run) throw new HttpError(404, 'No such workflow run')
    const w = run.waiting
    if (!w || w.kind !== 'ask' || w.name !== name) throw new HttpError(409, 'That question is not open.')
    if (choice !== null && w.options?.length && !w.options.includes(choice)) throw new HttpError(400, `Choose one of: ${w.options.join(', ')}.`)
    this.put(id, name, 'ask', 'ok', { value: choice })
    this.host.closeAsk(w.cardId, choice === null ? 'You withdrew the question' : `You answered: ${choice}`)
    void this.execute(id)
    return this.get(id)!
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
    } finally { this.ending.delete(id) }
  }

  // ---- the primitives ----
  private api(run: WorkflowRun, ac: AbortController, ends: Array<(i: EndInfo) => unknown>, cleanup: boolean): WorkflowApi {
    const id = run.id, used = new Set<string>()
    const claim = (name: string): void => {
      if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`Step name "${String(name).slice(0, 40)}" is not allowed: use 1 to 100 characters, no line breaks or |.`)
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
          const v = norm(await fn())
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
        const v = norm(await this.host.runAgent(this.get(id)!, name, spec, e?.data?.threadId, ac.signal, (threadId) => this.put(id, name, 'agent', 'started', { data: { threadId } })))
        alive()
        this.put(id, name, 'agent', 'ok', { value: v })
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
        const cur = this.get(id)!
        const wake = o?.timeout !== undefined ? (cur.waiting?.name === name && cur.waiting.wakeAt ? cur.waiting.wakeAt : Date.now() + dur(o.timeout)) : undefined
        return wait({ kind: 'wait', name, ...(wake ? { wakeAt: wake } : {}) }, 'waiting')
      },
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
          const child = this.start(workflow, input, { parentId: id, defer: true })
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
      onEnd: (fn) => { if (typeof fn === 'function') ends.push(fn) },
      Duration: { millis: (n) => n, seconds: (n) => n * 1000, minutes: (n) => n * 60_000, hours: (n) => n * 3_600_000, days: (n) => n * 86_400_000 },
      Schedule: { recurs: (times) => ({ times }), spaced: (times, delay) => ({ times, delay }), exponential: (times, delay, factor = 2) => ({ times, delay, factor }) },
      Schema: z,
      Option: { some: (value) => ({ _tag: 'Some' as const, value }), none: { _tag: 'None' as const }, isSome: (o) => o._tag === 'Some', getOrElse: (o, d) => (o._tag === 'Some' ? (o as unknown as { value: never }).value : d) },
    } satisfies Partial<WorkflowApi> & ThisType<Engine>
    // the methods above use `this` for the engine; bind them
    for (const k of ['ask', 'wait', 'sleep', 'invoke'] as const) (w as Record<string, unknown>)[k] = (w[k] as (...a: never[]) => unknown).bind(this)
    return w as unknown as WorkflowApi
  }
}
