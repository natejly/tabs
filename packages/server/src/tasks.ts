import { wakeAt, wakeFailed } from './errors.js'
import fs from 'node:fs'
import path from 'node:path'
import { type ChildProcess } from 'node:child_process'
import { fillMsg, msgOf, type Agent, type Task, type TaskKind, type TaskStatus } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { clearCheckin } from './feel.js'
import { boxProbeScript, boxStopped, boxStopScript, commitsSince, jobWake, killPid, logBytes, parseBoxProbe, pidAlive, readExit, readTail } from './jobs.js'
import { log } from './log.js'
import type { TaskEvent } from './plugins/types.js'
import { errMsg, uid } from './util.js'

export interface JobBind {
  sessionId?: string
  pid?: number
  handle?: string
  logPath?: string
  cwd?: string
  /** host: this machine. box: pid is inside the Bot's computer. */
  where?: 'host' | 'box'
  boxAgentId?: string
  /** The Bot that owns a worker started in a scope (a run's `rt:<id>`) that may not outlive it: where a late result is reported. */
  homeAgentId?: string
  /** Bot-to-Bot chain length of the starting turn (the finish wake carries it). */
  chain?: number
  /** Poll this pid. Off for in-process work and for a pid that is not on this machine. */
  watchPid?: boolean
  /** See Task.quietEnd. */
  quietEnd?: boolean
  /** Subagent: the model the run uses. */
  model?: string
}

/** Async work the agent started. Exit comes from the child process or a pid check, never a name search. */
export class Tasks {
  private coll: Coll<Task>
  private ctrls = new Map<string, AbortController>()
  private tails = new Map<string, string>()
  /** Untrusted sources a finished worker had read, until its wake goes out. */
  private taint = new Map<string, string[]>()
  /** Stops a Bot's computer has not answered yet. */
  private stops = new Map<string, Promise<void>>()
  private timer: NodeJS.Timeout
  constructor(private ctx: Ctx) {
    this.coll = new Coll<Task>(ctx.db, 'tasks')
    this.timer = setInterval(() => { void this.tick().catch(() => {}) }, 15_000)
    this.timer.unref()
  }

  stop(): void { clearInterval(this.timer) }

  list = (agentId?: string): Task[] => this.coll.list(agentId)
  get = (id: string): Task | undefined => this.coll.get(id)
  /** Untrusted sources the job's output may carry (kept until its finish wake goes out). */
  sourcesOf = (id: string): string[] => this.taint.get(id) ?? []

  /** `sources`: untrusted sources the job's output may carry; its finish wake starts tainted with them (a box command can print a tagged file). */
  start(agentId: string, kind: TaskKind, title: string, worker?: string, bind?: JobBind & { sources?: string[] }): { task: Task; signal: AbortSignal } {
    const { sources, ...row } = bind ?? {}
    const task: Task = { id: uid(), agentId, kind, title, status: 'running', startedAt: Date.now(), ...row }
    if (sources?.length) this.taint.set(task.id, sources)
    if (kind === 'subagent') {
      task.worker = worker ?? task.id
      task.handle ??= `sub:${task.worker}`
    }
    if (task.where !== 'box' && !task.logPath) task.logPath = path.join(this.ctx.cfg.dataRoot, 'jobs', `${task.id}.log`)
    this.seedLog(task)
    this.coll.put(task)
    const ctrl = new AbortController()
    this.ctrls.set(task.id, ctrl)
    this.ctx.hub.publish('task', task)
    this.event(task, 'started')
    return { task, signal: ctrl.signal }
  }

  attach(id: string, bind: JobBind): void {
    const task = this.coll.get(id)
    if (!task || task.status !== 'running') return
    Object.assign(task, bind)
    this.seedLog(task)
    this.coll.put(task)
    this.ctx.hub.publish('task', task)
    if (task.stoppingAt && task.pid) this.stopBox(task) // stopped while it was still being launched
  }

  /** The process we spawned exited. That event is the exit, including across the in-memory run. */
  watch(id: string, child: ChildProcess): void {
    if (child.pid) this.attach(id, { pid: child.pid, where: 'host', watchPid: false })
    child.once('exit', (code, signal) => {
      const task = this.coll.get(id)
      if (!task || task.status !== 'running') return
      this.close(task, code === 0 ? 'done' : 'failed', code, signal ? `Process was killed (${signal})` : undefined)
    })
  }

  touchHandle(handle: string, line = 'working', opts?: { idle?: boolean; waiting?: boolean }): void {
    const task = this.coll.list().find((t) => t.handle === handle && t.status === 'running')
    if (!task || task.where === 'box' || !task.logPath) return
    try {
      const bit = line.slice(0, 200)
      fs.appendFileSync(task.logPath, `${bit}\n`)
      task.logBytes = logBytes(task.logPath)
      task.logAt = Date.now()
      task.result = bit
      delete task.stalledAt
      if (opts?.idle) task.idleAt = Date.now()
      else delete task.idleAt
      if (opts?.waiting) task.waitingAt ??= Date.now()
      else delete task.waitingAt
      this.coll.put(task)
      this.ctx.hub.publish('task', task)
    } catch { /* log dir gone */ }
  }

  finishHandle(handle: string, status: Exclude<TaskStatus, 'running'>, result?: string, notify = true): void {
    const task = this.coll.list().find((t) => t.handle === handle && t.status === 'running')
    if (task) this.finish(task.id, status, result, notify)
  }

  /** One turn of the job behind `handle` ended in an error and the job goes on (a coding session whose process stays up). Its row does not change; plugins hear `failed`, once per `turn`. */
  turnFailed(handle: string, result: string, turn: string): void {
    const task = this.coll.list().find((t) => t.handle === handle && t.status === 'running')
    const a = task && this.ctx.agents.get(task.agentId)
    if (a) this.tellPlugins(a, { event: 'failed', task: { ...task, result }, told: true, turn })
  }

  /** `notify` false: the caller already has the result (foreground task); no follow-up turn. */
  finish(id: string, status: Exclude<TaskStatus, 'running'>, result?: string, notify = true, sources?: string[], retry?: Task['retry']): void {
    const task = this.coll.get(id)
    if (!task || task.status !== 'running') return
    if (task.stoppingAt) [status, result, notify, retry] = ['cancelled', 'Cancelled', false, undefined] // a stop was asked for during the launch, and the launch failed
    if (retry) { task.retryable = true; task.retry = retry } // before close persists and publishes
    if (sources?.length) this.taint.set(id, sources)
    this.close(task, status, task.exitCode ?? null, result, notify)
  }

  tail(id: string): string {
    const task = this.coll.get(id)
    if (!task) return ''
    if (task.where === 'box') return this.tails.get(id) ?? ''
    return readTail(task.logPath)
  }

  /** True when the job is stopped or being stopped. One in a Bot's computer stays `running` with `stoppingAt` until the computer says its processes are gone (`stopped` waits for that answer). */
  cancel(id: string): boolean {
    const task = this.coll.get(id)
    if (!task || task.status !== 'running') return false
    this.ctrls.get(id)?.abort()
    if (task.watchPid && task.where === 'box' && task.boxAgentId) {
      task.stoppingAt ??= Date.now()
      delete task.stopFailedAt
      this.coll.put(task)
      this.ctx.hub.publish('task', task)
      if (task.pid) this.stopBox(task) // no pid yet: `attach` or `finish` picks it up when the launch answers
      return true
    }
    if (task.watchPid && task.pid && task.where === 'host') killPid(task.pid)
    this.finish(id, 'cancelled', 'Cancelled', false)
    return true
  }

  /** Waits for the stop under way for this job, if any. True when the job is not running any more. */
  async stopped(id: string): Promise<boolean> {
    await this.stops.get(id)
    return this.coll.get(id)?.status !== 'running'
  }

  /** Kill switch: cancel every running shell/build job and every job in a Bot's computer (killing its process). Coding sessions belong to their plugin. */
  cancelJobs(): number {
    let n = 0
    for (const t of this.coll.list()) if (t.status === 'running' && (t.kind === 'shell' || t.kind === 'build' || t.where === 'box') && this.cancel(t.id)) n++
    return n
  }

  /** Owner tapped Retry on a config-error failure: ask the owning Bot to make the same call again, so every gate and approval applies as usual. */
  retry(id: string): boolean {
    const task = this.coll.get(id)
    if (!task || task.status !== 'failed' || !task.retryable || task.retriedAt || !task.retry) return false
    task.retriedAt = Date.now()
    this.coll.put(task)
    this.ctx.hub.publish('task', task)
    const { tool, input, sources } = task.retry
    const text = `[Tabs] The owner tapped Retry on the failed job "${task.title}". Call ${tool} again with exactly this input and do nothing else:\n${JSON.stringify(input)}`
    void this.ctx.loop.sendPrompt({ agentId: task.agentId, messageId: uid(), text, initiator: 'task', why: `Owner tapped Retry on "${task.title}"`, hidden: true, plain: true, ...(sources?.length ? { inheritSources: sources } : {}) }).catch((e) => wakeFailed(this.ctx, task.agentId, `Retry of "${task.title}"`, e))
    return true
  }

  /**
   * A live pid is still the job: keep it and let tick watch it.
   * A dead pid is closed from its exit file. In-process work has no pid to reattach.
   */
  recover(): void {
    for (const t of this.coll.list()) {
      if (t.status !== 'running') continue
      if (t.watchPid && t.pid && t.where === 'box') continue
      if (t.watchPid && t.pid && pidAlive(t.pid)) continue
      if (t.handle?.startsWith('tmux:') && !t.watchPid) continue // a remote Mac's tmux session outlives this server; host_session_stop closes it
      if (t.watchPid && t.pid) this.close(t, 'failed', readExit(t.logPath), 'process was gone after restart')
      else if (t.idleAt && !t.waitingAt) this.finish(t.id, 'done', 'Ended by a restart between turns; nothing was running', !t.handle?.startsWith('claude-code:')) // idle between turns: nothing in flight to fail
      else this.finish(t.id, 'failed', 'server restarted', !t.handle?.startsWith('claude-code:')) // a Claude Code session already got its restart notice (recoverSessions); a wake here would start a model turn at boot
    }
  }

  private ticking = false
  private lastSweep = 0
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return // a slow box probe can outlast the interval: two sweeps would each close the same job and wake its Bot twice
    this.ticking = true
    try { await this.sweep(now) } finally { this.ticking = false }
  }
  private async sweep(now: number): Promise<void> {
    const stallMs = (this.ctx.settings.get().loop.jobStallMin || 10) * 60_000
    // A sleep gap is not a stall: shift every running job's last-growth time by the time the server was not running sweeps.
    const real = Date.now(), gap = this.lastSweep ? real - this.lastSweep - 15_000 : 0 // real clock, not `now`: a caller-supplied time is not a sleep
    this.lastSweep = real
    if (gap > 120_000) for (const t of this.coll.list()) if (t.status === 'running' && t.logAt !== undefined) { t.logAt += gap; this.coll.put(t) }
    for (const id of this.coll.list().filter((x) => x.status === 'running').map((x) => x.id)) {
      // Read fresh for each job, and again after a probe: the probe waits (up to 15 s), and a row read before it would be written back over a job that finished or was cancelled meanwhile.
      let t = this.coll.get(id)
      if (!t || t.status !== 'running') continue
      if (t.stoppingAt) { if (t.pid) this.stopBox(t); continue } // the last try got no answer, or the server restarted during it
      try {
        if (t.watchPid && t.pid && t.where === 'box') {
          const probe = await this.probeBox(t)
          if (!probe) continue
          t = this.coll.get(id)
          if (!t || t.status !== 'running' || t.stoppingAt) continue
          this.tails.set(t.id, probe.tail)
          if (!probe.alive) { this.close(t, probe.exitCode === 0 ? 'done' : 'failed', probe.exitCode, probe.tail); continue }
          this.noteGrowth(t, probe.bytes, now, stallMs)
          continue
        }
        if (t.watchPid && t.pid && !pidAlive(t.pid)) {
          const code = readExit(t.logPath)
          this.close(t, code === 0 ? 'done' : 'failed', code, code === null ? 'Process ended without an exit status (it was likely killed)' : undefined)
          continue
        }
        if (t.logPath && t.where !== 'box' && !t.handle?.startsWith('tmux:')) this.noteGrowth(t, logBytes(t.logPath), now, stallMs)
        // ponytail: one git log per coding job per sweep. Drop it if the sweep gets slow.
        if (t.status === 'running' && this.rememberCommit(t)) { this.coll.put(t); this.ctx.hub.publish('task', t) }
      } catch { /* one bad job does not stop the sweep */ }
    }
  }

  /** First commit since start, for coding jobs. The panel shows this and nothing the supervisor has not seen. */
  private rememberCommit(t: Task): boolean {
    if (t.kind !== 'cli' || !t.cwd) return false
    const c = commitsSince(t.cwd, t.startedAt)[0]
    if (!c || c === t.commit) return false
    t.commit = c
    return true
  }

  private seedLog(task: Task): void {
    if (!task.logPath || task.where === 'box') return
    fs.mkdirSync(path.dirname(task.logPath), { recursive: true })
    if (!fs.existsSync(task.logPath)) fs.writeFileSync(task.logPath, '')
    task.logBytes = logBytes(task.logPath)
    task.logAt ??= Date.now()
  }

  private noteGrowth(t: Task, bytes: number, now: number, stallMs: number): void {
    if (t.logAt === undefined) { t.logBytes = bytes; t.logAt = now; this.coll.put(t); return }
    if (bytes > (t.logBytes ?? 0)) {
      t.logBytes = bytes
      t.logAt = now
      delete t.stalledAt
      delete t.idleAt
      delete t.waitingAt
      this.coll.put(t)
      this.ctx.hub.publish('task', t)
      return
    }
    if (!t.stalledAt && !t.idleAt && now - t.logAt >= stallMs) { // idle = waiting on the owner or between turns, nothing is stuck
      t.stalledAt = now
      this.coll.put(t)
      this.ctx.hub.publish('task', t)
      this.wake(t, 'stalled')
    }
  }

  private close(task: Task, status: Exclude<TaskStatus, 'running'>, exitCode: number | null, result?: string, notify = true): void {
    if (task.status !== 'running') return
    task.status = status
    delete task.stoppingAt
    delete task.stopFailedAt
    task.endedAt = Date.now()
    task.exitCode = exitCode
    const logTail = task.where === 'box' ? (this.tails.get(task.id) ?? result ?? '') : readTail(task.logPath)
    this.tails.delete(task.id)
    const commits = task.cwd ? commitsSince(task.cwd, task.startedAt) : []
    if (task.kind === 'cli' && commits[0]) task.commit = commits[0]
    const text = jobWake({ kind: task.kind, title: task.title, status, worker: task.worker, exitCode, logTail, commits, result, retryable: task.retryable })
    task.result = (result ?? text).slice(0, 20_000)
    this.coll.put(task)
    this.ctrls.delete(task.id)
    clearCheckin(this.ctx, task.id)
    this.ctx.hub.publish('task', task)
    const note = this.event(task, status === 'done' ? 'finished' : status === 'failed' ? 'failed' : 'cancelled', { ...(notify ? {} : { told: true as const }), ...(result === undefined ? { printed: logTail } : {}) })
    if (notify && status !== 'cancelled') this.send(task, note ? `${text}\n${note}` : text, result)
  }

  private wake(task: Task, status: 'stalled'): void {
    const logTail = task.where === 'box' ? (this.tails.get(task.id) ?? '') : readTail(task.logPath)
    const commits = task.cwd ? commitsSince(task.cwd, task.startedAt) : []
    const text = jobWake({ kind: task.kind, title: task.title, status, worker: task.worker, exitCode: task.exitCode, logTail, commits })
    const note = this.event(task, 'stalled')
    this.send(task, note ? `${text}\n${note}` : text)
  }

  private send(task: Task, text: string, result?: string): void {
    const sub = task.kind === 'subagent'
    const why = `${sub ? 'Subagent' : 'Background job'} "${task.title}" ${task.status === 'running' ? 'stalled' : task.status === 'done' ? 'finished' : 'failed'}`
    const inheritSources = this.taint.get(task.id)
    this.taint.delete(task.id)
    // An ephemeral run scope (a routine's `rt:<id>`) is not an agent: nobody can take this turn, and the result is already on the task row. Leave the owner a passive notice (no turn, no outside send, not actionable) under a stable id so a stalled notice is replaced by the finish. No home Bot (deleted, or a pre-upgrade task): drop quietly, not as a loud wake failure.
    if (!this.ctx.agents.get(task.agentId) && !this.ctx.plugins.threadDriver(task.agentId)) {
      const home = task.homeAgentId ? this.ctx.agents.get(task.homeAgentId) : undefined
      if (home) {
        const summary = `${task.status === 'running' ? 'Stalled after its run ended.' : task.status === 'done' ? `Finished after its run ended. ${result ?? ''}` : `Failed after its run ended. ${result ?? ''}`}`.trim()
        try {
          this.ctx.inbox.publish({ id: `late-result:${task.id}`, pluginId: 'core', agentId: home.id, kind: 'info', title: `Late result: ${task.title}`, summary, href: `chat/${home.id}`, actionable: false })
          this.ctx.audit.log('wake_noticed', task.agentId, { task: task.id, title: task.title })
          return
        } catch { /* inbox down: fall through to the quiet drop */ }
      }
      this.ctx.audit.log('wake_dropped', task.agentId, { task: task.id, title: task.title })
      return
    }
    void this.ctx.loop.sendPrompt({ agentId: task.agentId, messageId: uid(), text, initiator: 'task', reportsWork: true, why, ...wakeAt(this.ctx, task.agentId, task.sessionId), ...(task.chain ? { chain: task.chain } : {}), ...(inheritSources?.length ? { inheritSources } : {}), ...(sub ? { hidden: true, plain: true } : {}) }).catch((e) => wakeFailed(this.ctx, task.agentId, `${sub ? 'Subagent' : 'Background job'} "${task.title}"`, e))
  }

  private async probeBox(t: Task): Promise<ReturnType<typeof parseBoxProbe>> {
    if (!t.boxAgentId || !t.pid || !t.logPath) return null
    const agent = this.ctx.agents.get(t.boxAgentId)
    if (!agent) return null
    const box = this.ctx.slots.get('sandbox', { agent })
    // Never start a computer just to check on a job: a stopped or removed box took its jobs with it.
    const state = await box.state(agent.id)
    if (state === 'stopped' || state === 'absent') return { alive: false, bytes: 0, exitCode: null, tail: '' }
    if (state !== 'running') return null
    const r = await box.exec(agent.id, boxProbeScript(t.pid, t.logPath), { timeoutSec: 15 })
    return parseBoxProbe(r.output)
  }

  private stopBox(t: Task): void {
    if (this.stops.has(t.id)) return
    this.stops.set(t.id, this.boxKill(t).then(() => undefined, (e: unknown) => errMsg(e)).then((failed) => {
      this.stops.delete(t.id)
      const cur = this.coll.get(t.id)
      if (!cur || cur.status !== 'running') return
      if (failed === undefined) return this.close(cur, 'cancelled', null, 'Cancelled', false)
      if (cur.stopFailedAt) return // already said; the next sweep tries again
      cur.stopFailedAt = Date.now()
      this.coll.put(cur)
      this.ctx.hub.publish('task', cur)
      log.warn('box', `[box] could not stop job ${cur.id}:`, { extra: failed })
      const a = this.ctx.agents.get(cur.agentId) ?? this.ctx.agents.get(cur.homeAgentId ?? '')
      const msg = msgOf('Could not confirm that "{title}" stopped. It may still be running. Tabs keeps trying to stop it.', { title: cur.title })
      if (a) this.ctx.tx.add(a.id, a.currentSessionId, { kind: 'notice', text: fillMsg(msg), msg })
    }).catch((e: unknown) => log.warn('box', '[box] stop:', { extra: errMsg(e) }))) // the database closes while a stop is under way (quit): the row keeps `stoppingAt`, so the next start finishes it
  }

  /** Resolves once nothing of the job is left in the Bot's computer; throws when that is not known. */
  private async boxKill(t: Task): Promise<void> {
    const agent = t.boxAgentId ? this.ctx.agents.get(t.boxAgentId) : undefined
    if (!agent) return // deleted, and its computer with it
    const box = this.ctx.slots.get('sandbox', { agent })
    const state = await box.state(agent.id)
    if (state === 'stopped' || state === 'absent') return // a computer that is off runs nothing
    if (state !== 'running') throw new Error('the computer did not answer')
    const r = await box.exec(agent.id, boxStopScript(t.pid ?? 0, t.logPath ?? ''), { timeoutSec: 20 })
    if (!boxStopped(r.output)) throw new Error(`exit ${r.exitCode}: ${r.output.trim().slice(-200) || 'no output'}`)
  }

  /** Writes the task's card line, then lets plugins react (`taskEvent`); their lines come back to ride on the wake message. */
  private event(task: Task, event: TaskEvent['event'], more: Pick<TaskEvent, 'told' | 'printed'> = {}): string | undefined {
    const a = this.ctx.agents.get(task.agentId)
    if (!a) return undefined
    if (!(task.quietEnd && event !== 'started')) this.ctx.tx.add(a.id, a.currentSessionId, {
      kind: 'task_event', taskId: task.id, taskKind: task.kind, title: task.title, event,
      ...(task.result !== undefined && event !== 'started' ? { result: task.result.slice(0, 4000) } : {}),
    })
    return this.tellPlugins(a, { event, task, ...more })
  }

  private tellPlugins(a: Agent, e: TaskEvent): string | undefined {
    const notes: string[] = []
    for (const m of this.ctx.plugins.activeFor(a)) {
      try { const n = m.taskEvent?.(this.ctx, e); if (n) notes.push(n) } catch (e) { log.error('plugin', `[plugin ${m.id}] taskEvent failed: ${errMsg(e)}`) }
    }
    return notes.join('\n') || undefined
  }
}
