import { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import { mem } from '../claude-code/memory.js'
import { CODING_FREE_PCT, CODING_PAUSE_PCT } from './gate.js'

export interface CodingJob {
  id: string
  agentId: string
  pid: number
  log: string
  worktree: string
  repo: string
  engine: 'cursor' | 'claude'
  command: string
  status: 'running' | 'paused' | 'done' | 'failed'
  startedAt: number
  report?: string
}

export interface SpawnHandle { pid: number; exited: Promise<number>; stop(sig: NodeJS.Signals): void }
export interface CodingDeps {
  mem(): number
  spawn(argv: string[], cwd: string, log: string): SpawnHandle
  worktree(repo: string, slug: string): string
  git(cwd: string, args: string[]): string
}

const slugOf = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'job'

function realWorktree(repo: string, slug: string): string {
  const dest = path.resolve(repo, '..', `wt-${slug}`)
  let branch = 'main'
  try { branch = execFileSync('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 10_000 }).trim() } catch { /* main */ }
  const name = `wt-${slug}`
  try { execFileSync('git', ['-C', repo, 'worktree', 'add', '-B', name, dest, `origin/${branch}`], { timeout: 120_000 }) }
  catch { execFileSync('git', ['-C', repo, 'worktree', 'add', '-B', name, dest, 'HEAD'], { timeout: 120_000 }) }
  return dest
}

function realSpawn(argv: string[], cwd: string, log: string): SpawnHandle {
  fs.mkdirSync(path.dirname(log), { recursive: true })
  const out = fs.openSync(log, 'a')
  const child = spawn(argv[0]!, argv.slice(1), { cwd, detached: true, stdio: ['ignore', out, out] })
  child.unref()
  const exited = new Promise<number>((resolve) => {
    child.on('error', () => resolve(127))
    child.on('exit', (code) => resolve(code ?? 1))
  })
  return {
    pid: child.pid ?? 0,
    exited,
    stop(sig) { try { if (child.pid) process.kill(child.pid, sig) } catch { /* already gone */ } },
  }
}

const gitText = (cwd: string, args: string[]): string => {
  try { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 15_000 }).trim() } catch (e) { return (e as { stdout?: string }).stdout?.trim() || '(git failed)' }
}

/** Test seam. Real runs use git worktrees and a detached headless process. */
export const codingDeps: CodingDeps = {
  mem: () => mem.level(),
  spawn: realSpawn,
  worktree: realWorktree,
  git: gitText,
}

export const codingJobs = (ctx: Ctx) => ctx.store<CodingJob>('coding_jobs')

const handles = new Map<string, SpawnHandle>()

function modelId(ctx: Ctx, explicit?: string): string {
  const raw = explicit?.trim() || ctx.settings.get().model || 'grok-4.7-high'
  return raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw
}

function argvFor(engine: 'cursor' | 'claude', model: string, brief: string): string[] {
  const full = `${brief}\n\nFinish protocol: commit, merge the latest integration branch, push (re-merge if rejected, never force), and report what git shows.`
  return engine === 'claude'
    ? ['claude', '-p', full]
    : ['cursor-agent', '-p', '--force', '--model', model || 'grok-4.7-high', '--output-format', 'stream-json', full]
}

function finish(ctx: Ctx, job: CodingJob, code: number, deps: CodingDeps): void {
  const cur = codingJobs(ctx).get(job.id)
  if (!cur || cur.status === 'done' || cur.status === 'failed') return
  const logLine = deps.git(cur.worktree, ['log', '-1', '--oneline'])
  const status = deps.git(cur.worktree, ['status', '--short', '--branch'])
  const report = `Headless ${cur.engine} run ${code === 0 ? 'finished' : 'failed'} in ${cur.worktree} (exit ${code}).\ngit log: ${logLine}\ngit status:\n${status || '(clean)'}`
  const next: CodingJob = { ...cur, status: code === 0 ? 'done' : 'failed', report }
  codingJobs(ctx).put(next)
  handles.delete(job.id)
  const agent = ctx.agents.get(cur.agentId)
  if (!agent) return
  ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'assistant_text', text: report, streaming: false, proactive: { source: 'task', why: `Coding job ${cur.id} ${next.status}` } })
}

/** Start a headless coding job. Throws when memory is too low. Returns the one-sentence acknowledgement. */
export function startCoding(ctx: Ctx, o: { agentId: string; repo: string; brief: string; engine?: 'cursor' | 'claude'; slug?: string; model?: string }, deps: CodingDeps = codingDeps): { ack: string; job: CodingJob } {
  const store = codingJobs(ctx)
  const running = store.list().filter((j) => j.status === 'running' || j.status === 'paused')
  const free = deps.mem()
  const newestOf = (rows: CodingJob[]) => [...rows].sort((a, b) => a.startedAt - b.startedAt).at(-1)
  if (free < CODING_PAUSE_PCT && running.length) {
    const newest = newestOf(running)!
    handles.get(newest.id)?.stop('SIGSTOP')
    store.put({ ...newest, status: 'paused' })
    throw new Error(`Paused the newest coding job (${newest.id}); only ${Math.round(free)}% memory is free.`)
  }
  if (free < CODING_FREE_PCT) throw new Error(`Only ${Math.round(free)}% memory is free. Coding runs start at ${CODING_FREE_PCT}% or more.`)
  const engine = o.engine === 'claude' ? 'claude' : 'cursor'
  const slug = slugOf(o.slug || o.brief)
  const worktree = deps.worktree(o.repo, slug)
  const argv = argvFor(engine, modelId(ctx, o.model), o.brief.trim())
  const log = path.join(worktree, '.boathouse-coding.log')
  const handle = deps.spawn(argv, worktree, log)
  const job: CodingJob = {
    id: uid(), agentId: o.agentId, pid: handle.pid, log, worktree, repo: o.repo, engine, command: argv.join(' '),
    status: 'running', startedAt: Date.now(),
  }
  store.put(job)
  handles.set(job.id, handle)
  void handle.exited.then((code) => finish(ctx, job, code, deps)).catch(() => {})
  return { ack: `Starting a headless ${engine} run in ${worktree}.`, job }
}

/** Pause the newest running job when memory drops under 15%. Called from the plugin timer; tests call it directly. */
export function gateRunning(ctx: Ctx, deps: CodingDeps = codingDeps): void {
  if (deps.mem() >= CODING_PAUSE_PCT) return
  const running = codingJobs(ctx).list().filter((j) => j.status === 'running')
  const newest = [...running].sort((a, b) => a.startedAt - b.startedAt).at(-1)
  if (!newest) return
  handles.get(newest.id)?.stop('SIGSTOP')
  codingJobs(ctx).put({ ...newest, status: 'paused' })
}
