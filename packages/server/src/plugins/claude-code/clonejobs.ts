import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { CodeRepo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { repoExecPairs, safeEnv } from './git.js'
import { config } from './store.js'

/** Background project clones (P25, T3 ProjectCloneTracker): staged progress parsed from git, cancel, retry, and the SSH/HTTPS fallback. Jobs live in memory; the folder only joins the project list once git finishes. */
export type CloneStage = 'connecting' | 'counting' | 'receiving' | 'resolving' | 'checkout'
export type ClonePhase = 'running' | 'done' | 'failed' | 'cancelled'
export interface CloneSnapshot { id: string; url: string; destinationPath: string; phase: ClonePhase; stage: CloneStage; percent: number | null; detail: string | null; stalled: boolean; error: string | null; startedAt: number; endedAt: number | null; repoId?: string; label: string }
interface Job extends CloneSnapshot { proc?: ChildProcess; lastOutput: number; parent: string | undefined; done: Promise<CloneSnapshot> }

/** Test seam, like git.ts: the real spawn is a fake git in tests. */
export const env = { spawn: spawn as (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess, stallMs: 20_000, timeoutMs: 600_000 }
const jobs = new Map<string, Job>()
const AUTH = /permission denied|authentication failed|could not read (username|password)|host key verification|publickey|terminal prompts disabled|repository not found/i

/** One line of `git clone --progress` stderr as a stage and percent, or undefined for noise. */
export function parseCloneProgress(line: string): { stage: CloneStage; percent: number | null; detail: string } | undefined {
  const t = line.replace(/^remote:\s*/, '').trim()
  if (!t) return
  const pct = /(\d{1,3})%/.exec(t)
  const percent = pct ? Math.min(100, Number(pct[1])) : null
  const detail = t.slice(0, 200)
  if (/^(Enumerating|Counting|Compressing) objects/i.test(t)) return { stage: 'counting', percent, detail }
  if (/^Receiving objects/i.test(t)) return { stage: 'receiving', percent, detail }
  if (/^Resolving deltas/i.test(t)) return { stage: 'resolving', percent, detail }
  if (/^(Updating files|Checking out)/i.test(t)) return { stage: 'checkout', percent, detail }
  if (/^Cloning into/i.test(t)) return { stage: 'connecting', percent: null, detail }
}

/** host, owner and repo of a clone URL (https, ssh:// or scp-style); undefined for anything else. */
export function urlParts(u: string): { host: string; owner: string; repo: string } | undefined {
  const m = /^(?:https:\/\/|ssh:\/\/)(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)\/?$/.exec(u) ?? /^git@([\w.-]+):(.+)$/.exec(u)
  if (!m) return
  const segs = m[2]!.replace(/\.git$/, '').split('/').filter(Boolean)
  if (segs.length < 2) return
  const safe = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '')
  return { host: safe(m[1]!.toLowerCase()), owner: segs.slice(0, -1).map(safe).join('/'), repo: safe(segs[segs.length - 1]!) }
}

/** The other protocol for a URL whose auth failed: ssh to https for any host, https to ssh for GitHub only (T3). */
export function fallbackUrl(u: string): string | undefined {
  const p = urlParts(u); if (!p) return
  if (/^https:\/\//.test(u)) return p.host === 'github.com' ? `git@github.com:${p.owner}/${p.repo}.git` : undefined
  return `https://${p.host}/${p.owner}/${p.repo}.git`
}

/** Where a clone goes: `<parent>/<name>`, or `<parent>/<host>/<owner>/<repo>` when "Clone into host folders" is on. A taken folder gets -2, -3 and so on. */
export function cloneDest(root: string, u: string, byHost: boolean, name: string): string {
  const p = byHost ? urlParts(u) : undefined
  const base = p ? path.join(root, p.host, p.owner, p.repo) : path.join(root, name)
  if (!name && !p) throw new HttpError(400, 'Give the project a name.')
  for (let n = 1; n < 100; n++) { const d = n === 1 ? base : `${base}-${n}`; if (!fs.existsSync(d)) return d }
  throw new HttpError(409, 'That folder name is taken.')
}

const snap = (j: Job): CloneSnapshot => {
  const { proc: _p, lastOutput, parent: _a, done: _d, ...s } = j
  return { ...s, stalled: j.phase === 'running' && Date.now() - lastOutput > env.stallMs }
}
export const listClones = (): CloneSnapshot[] => [...jobs.values()].map(snap).sort((a, b) => b.startedAt - a.startedAt)
export const getClone = (id: string): CloneSnapshot | undefined => { const j = jobs.get(id); return j && snap(j) }

function attempt(j: Job, url: string, dir: string): Promise<{ ok: boolean; err: string }> {
  // The folder the clone goes into may itself be a repo: its program settings are emptied, like every git run here (no attribute source: the clone's own LFS files must still be fetched).
  return repoExecPairs(path.dirname(dir)).then((repo) => new Promise<{ ok: boolean; err: string }>((resolve) => {
    const args = ['-c', 'protocol.ext.allow=never', '-c', 'protocol.file.allow=never', 'clone', '--progress', '--', url, dir]
    const proc = env.spawn('git', args, { cwd: path.dirname(dir), env: safeEnv({ GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }, { repo }) })
    j.proc = proc
    let buf = '', tail = ''
    const timer = setTimeout(() => proc.kill('SIGTERM'), env.timeoutMs)
    const line = (l: string): void => {
      j.lastOutput = Date.now(); tail = (tail + '\n' + l).slice(-600)
      const p = parseCloneProgress(l); if (p) { j.stage = p.stage; j.percent = p.percent; j.detail = p.detail }
    }
    proc.stderr?.on('data', (d: Buffer) => { buf += d.toString(); const parts = buf.split(/[\r\n]+/); buf = parts.pop()!; parts.forEach(line) })
    proc.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, err: errMsg(e) }) })
    proc.on('close', (code) => { clearTimeout(timer); if (buf) line(buf); resolve({ ok: code === 0, err: tail.trim() }) })
  }), (e) => ({ ok: false, err: errMsg(e) }))
}

async function run(ctx: Ctx, j: Job, byHost: boolean): Promise<CloneSnapshot> {
  const dir = j.destinationPath
  let url = j.url
  try {
    fs.mkdirSync(path.dirname(dir), { recursive: true })
    let r = await attempt(j, url, dir)
    const alt = !r.ok && j.phase === 'running' && AUTH.test(r.err) ? fallbackUrl(url) : undefined
    if (alt) { fs.rmSync(dir, { recursive: true, force: true }); url = alt; j.detail = `Retrying over ${/^https:/.test(alt) ? 'HTTPS' : 'SSH'}`; j.stage = 'connecting'; j.percent = null; r = await attempt(j, url, dir) }
    if (j.phase === 'cancelled') { fs.rmSync(dir, { recursive: true, force: true }); return snap(j) }
    if (!r.ok) throw new Error(r.err.split('\n').filter(Boolean).pop() ?? 'git clone failed')
    const { addRepo } = await import('./repos.js')
    const added = await addRepo(ctx, dir)
    Object.assign(j, { phase: 'done', percent: 100, repoId: added.repo.id, label: added.repo.label, error: null })
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true }) // never leave a half clone behind
    if (j.phase !== 'cancelled') Object.assign(j, { phase: 'failed', error: `Clone failed: ${errMsg(e)}`.slice(0, 300) })
  }
  j.endedAt = Date.now(); j.proc = undefined
  void byHost
  return snap(j)
}

export function startClone(ctx: Ctx, rawUrl: string, parent: string | undefined, root: string, name: string): Job {
  const url = rawUrl
  const byHost = config(ctx).cloneHostFolders === true
  const dest = cloneDest(root, url, byHost, name)
  const j = { id: Math.random().toString(36).slice(2, 10), url, destinationPath: dest, phase: 'running', stage: 'connecting', percent: null, detail: null, stalled: false, error: null, startedAt: Date.now(), endedAt: null, label: path.basename(dest), lastOutput: Date.now(), parent } as Job
  jobs.set(j.id, j)
  if (jobs.size > 30) for (const [k, v] of jobs) { if (v.phase !== 'running') { jobs.delete(k); break } }
  j.done = run(ctx, j, byHost)
  return j
}

export function cancelClone(id: string): CloneSnapshot {
  const j = jobs.get(id)
  if (!j) throw new HttpError(404, 'No such clone')
  if (j.phase === 'running') { j.phase = 'cancelled'; j.error = null; j.proc?.kill('SIGTERM') }
  return snap(j)
}

export const cloneParent = (id: string): { url: string; parent: string | undefined } => {
  const j = jobs.get(id)
  if (!j) throw new HttpError(404, 'No such clone')
  if (j.phase === 'running') throw new HttpError(409, 'That clone is still running.')
  return { url: j.url, parent: j.parent }
}

export type { CodeRepo }
