import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Job, JobKind, JobStatus } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { tailOf, uid } from './util.js'

const KEY = 'jobs'
export const DEFAULT_STALL_MIN = 10

/** PID exists. EPERM means it exists and we cannot signal it. Not a name search. */
export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

export interface Evidence { status?: string; log?: string; commits?: string[]; exitCode?: number | null }

const FILE = /`([^`\n]{1,200})`/g
const DONE = /\b(done|finished|completed|passed)\b/i
const FAIL = /\bfailed\b/i
const VAGUE = /waiting for chat|finish loading|almost done|still loading|queued follow-up/i

/** A progress sentence is grounded only when the evidence (status, log, commits) confirms each concrete claim. */
export function claimGrounded(text: string, ev: Evidence): { ok: boolean; missing: string[] } {
  const hay = `${ev.status ?? ''}\n${ev.log ?? ''}\n${(ev.commits ?? []).join('\n')}`
  const missing: string[] = []
  if (DONE.test(text) && ev.status !== 'done') missing.push('status done')
  if (FAIL.test(text) && ev.status !== 'failed' && ev.status !== 'stalled') missing.push('status failed')
  if (VAGUE.test(text) && !VAGUE.test(hay)) missing.push('confirming log')
  for (const m of text.matchAll(FILE)) if (!hay.includes(m[1]!)) missing.push(m[1]!)
  return { ok: missing.length === 0, missing }
}

type Stored = Job & { wake: boolean; head?: string }

const sha = (s: string) => /^[0-9a-f]{7,40}$/.test(s)

function headOf(cwd: string): string | undefined {
  try {
    const s = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, timeout: 2000, encoding: 'utf8' }).trim()
    return sha(s) ? s : undefined
  } catch { return undefined }
}

function commitsSince(cwd: string, from: string): string[] {
  if (!sha(from)) return []
  try {
    return execFileSync('git', ['log', '--oneline', `${from}..HEAD`], { cwd, timeout: 5000, encoding: 'utf8' })
      .split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20)
  } catch { return [] }
}

/** Long-running work: pid or handle, a log file, stall detection, one wake on exit or stall. */
export class Jobs {
  private rows: Stored[] = []
  private seen = new Map<string, { bytes: number; at: number }>()
  private timer?: NodeJS.Timeout
  constructor(private ctx: Ctx) { this.rows = this.load() }

  list(agentId?: string): Job[] {
    return this.rows.filter((j) => !agentId || j.agentId === agentId).map((j) => this.pub(j))
  }

  open(i: { id?: string; agentId: string; sessionId: string; kind: JobKind; title: string; handle?: string; cwd?: string; wake?: boolean }): Job {
    const cur = i.id ? this.rows.find((j) => j.id === i.id) : undefined
    if (cur && (cur.status === 'running' || cur.status === 'stalled')) return this.pub(cur)
    const id = i.id ?? uid()
    const logPath = path.join(this.ctx.cfg.dataRoot, 'job-logs', `${id}.log`)
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    const job: Stored = {
      id, agentId: i.agentId, sessionId: i.sessionId, kind: i.kind, title: i.title.slice(0, 200),
      status: 'running', handle: i.handle, cwd: i.cwd, logPath, startedAt: Date.now(), wake: i.wake !== false,
      ...(i.cwd ? { head: headOf(i.cwd) } : {}),
    }
    this.rows.push(job)
    this.seen.set(id, { bytes: 0, at: job.startedAt })
    this.save()
    this.ctx.hub.publish('job', this.pub(job))
    return this.pub(job)
  }

  /** Record the OS pid. Exit is observed later by pidAlive, not by scraping a screen. */
  attach(id: string, proc: { pid?: number }): void {
    const j = this.rows.find((x) => x.id === id)
    if (!j || !proc.pid) return
    j.pid = proc.pid
    this.save()
    this.ctx.hub.publish('job', this.pub(j))
  }

  append(id: string, text: string): void {
    const j = this.rows.find((x) => x.id === id)
    if (!j || !text) return
    fs.appendFileSync(j.logPath, text.endsWith('\n') ? text : `${text}\n`)
    j.tail = tailOf((j.tail ?? '') + text, 800)
    const sz = this.size(j)
    this.seen.set(j.id, { bytes: sz, at: Date.now() })
    if (j.status === 'stalled') j.status = 'running'
    this.save()
    this.ctx.hub.publish('job', this.pub(j))
  }

  appendByHandle(handle: string, text: string): void {
    const j = this.rows.find((x) => x.handle === handle && (x.status === 'running' || x.status === 'stalled'))
    if (j) this.append(j.id, text)
  }

  complete(id: string, status: Exclude<JobStatus, 'running'>, extra?: { exitCode?: number | null; wake?: boolean }): void {
    const j = this.rows.find((x) => x.id === id)
    if (!j || j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') return
    this.finish(j, status, extra)
  }

  completeByHandle(handle: string, status: Exclude<JobStatus, 'running'>, extra?: { exitCode?: number | null; wake?: boolean }): void {
    const j = this.rows.find((x) => x.handle === handle && (x.status === 'running' || x.status === 'stalled'))
    if (!j || (j.pid && pidAlive(j.pid))) return
    this.finish(j, status, extra)
  }

  stop(id: string): boolean {
    const j = this.rows.find((x) => x.id === id)
    if (!j || (j.status !== 'running' && j.status !== 'stalled')) return false
    if (j.pid && pidAlive(j.pid)) { try { process.kill(j.pid, 'SIGTERM') } catch { /* already gone */ } }
    this.finish(j, 'cancelled', { wake: j.wake })
    if (j.handle) this.ctx.tasks.cancel(j.handle)
    return true
  }

  tail(id: string, n = 80): string {
    const j = this.rows.find((x) => x.id === id)
    if (!j) return ''
    try { return fs.readFileSync(j.logPath, 'utf8').split('\n').slice(-n).join('\n') } catch { return j.tail ?? '' }
  }

  /** Stall when the log has not grown. A dead pid is an exit. */
  tick(now = Date.now()): void {
    const limit = this.stallMs()
    for (const j of [...this.rows]) {
      if (j.status !== 'running' && j.status !== 'stalled') continue
      if (j.pid && !pidAlive(j.pid)) { this.finish(j, 'failed', { exitCode: null }); continue }
      if (j.status !== 'running') continue
      const sz = this.size(j)
      const prev = this.seen.get(j.id) ?? { bytes: sz, at: j.startedAt }
      if (sz !== prev.bytes) { this.seen.set(j.id, { bytes: sz, at: now }); continue }
      if (now - prev.at >= limit) this.finish(j, 'stalled', { wake: true })
    }
  }

  recover(): void {
    for (const j of [...this.rows]) {
      if (j.status !== 'running' && j.status !== 'stalled') continue
      if (j.pid && pidAlive(j.pid)) { this.seen.set(j.id, { bytes: this.size(j), at: Date.now() }); continue }
      if (j.pid) this.finish(j, 'failed', { exitCode: null, wake: j.wake })
    }
    this.timer?.unref?.()
    clearInterval(this.timer)
    this.timer = setInterval(() => { try { this.tick() } catch { /* a stall check must not take down the server */ } }, 30_000)
    this.timer.unref?.()
  }

  stopTimer(): void { clearInterval(this.timer) }

  private finish(j: Stored, status: Exclude<JobStatus, 'running'>, extra?: { exitCode?: number | null; wake?: boolean }): void {
    if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') return
    j.status = status
    j.endedAt = Date.now()
    if (extra?.exitCode !== undefined) j.exitCode = extra.exitCode
    if (j.cwd && j.head) j.commits = commitsSince(j.cwd, j.head)
    j.tail = tailOf(this.tail(j.id), 800)
    this.save()
    this.ctx.hub.publish('job', this.pub(j))
    if (extra?.wake === false || (!j.wake && status !== 'stalled')) return
    const text = [
      `[Job ${j.kind} "${j.title}" ${j.status}]`,
      `status: ${j.status}`,
      `exit: ${j.exitCode ?? 'none'}`,
      j.commits?.length ? `commits:\n${j.commits.join('\n')}` : 'commits: none',
      `log:\n${j.tail || '(empty)'}`,
      'Tell the owner only what this message, the log, or these commits confirm. If it is not here, say you do not have it.',
      ...(j.kind === 'cursor' ? ['A follow-up is another cursor_run with resume set to the session id in the log. Do not paste into a terminal.'] : []),
    ].join('\n')
    const hidden = j.kind === 'subagent' || j.kind === 'cursor'
    void this.ctx.loop.sendPrompt({
      agentId: j.agentId, messageId: uid(), text, initiator: 'task',
      why: `Job "${j.title}" ${j.status}`,
      ...(hidden ? { hidden: true, plain: true } : {}),
    }).catch(() => {})
  }

  private stallMs(): number {
    const n = this.ctx.settings.get().jobStallMin
    return (typeof n === 'number' && n >= 1 ? n : DEFAULT_STALL_MIN) * 60_000
  }

  private size(j: Stored): number {
    try { return fs.statSync(j.logPath).size } catch { return 0 }
  }

  private pub(j: Stored): Job {
    const { wake: _w, head: _h, ...rest } = j
    return rest
  }

  private load(): Stored[] {
    const raw = kvGet(this.ctx.db, KEY)
    if (!raw) return []
    try {
      const rows = JSON.parse(raw) as Stored[]
      return Array.isArray(rows) ? rows : []
    } catch { return [] }
  }

  private save(): void { kvSet(this.ctx.db, KEY, JSON.stringify(this.rows)) }
}
