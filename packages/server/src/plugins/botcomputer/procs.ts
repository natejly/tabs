import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { uid } from '../../util.js'
import { real } from '../claude-code/realpath.js'
import { secretRoots, under } from '../claude-code/secretpaths.js'
import { botRoot, homeOf, notInPlace, resolveIn, scrubbedEnv } from './home.js'
import { createLog, readTail, trimLog } from './logfile.js'

/** One process a Bot started on its computer. Spawned detached in its own process group, so closing the app, another session or a server restart never kills it; only Stop, Wipe or its own timeout does. */
export interface ProcRec {
  id: string; agentId: string; pid: number; command: string; cwd: string; startedAt: number; endedAt?: number
  exitCode?: number | null; status: 'running' | 'exited' | 'stopped'; bg: boolean; sandbox: 'bwrap' | 'none'; timedOut?: boolean
  /** The linked computer (peer id) this process runs on, when the Bot's computer is not this server. Its pid belongs to that machine. */
  host?: string
}
export const procsOf = (ctx: Ctx) => ctx.store<ProcRec>('botprocs')

export const LIMITS = { bgPerBot: 8, logBytes: 20 * 1024 * 1024, keepRecords: 60, tailBytes: 12_000, fgMaxSec: 540 }

let bwrapOk: boolean | undefined
/** Real filesystem isolation (owner's home and the data root are replaced by empty folders for the process) where bubblewrap works unprivileged; otherwise only the command policy applies. */
export function sandboxAvailable(): boolean {
  if (bwrapOk !== undefined) return bwrapOk
  try { bwrapOk = spawnSync('bwrap', ['--ro-bind', '/', '/', '--tmpfs', '/tmp', 'true'], { timeout: 5000 }).status === 0 } catch { bwrapOk = false }
  return bwrapOk
}
export const resetSandboxProbe = (v?: boolean): void => { bwrapOk = v }

function toolchainBinds(ownerHome: string): string[] {
  const out: string[] = []
  const secrets = secretRoots({})
  for (const e of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!e || !under(e, ownerHome) || !fs.existsSync(e) || secrets.some((s) => under(real(e), s))) continue
    out.push(e)
    const parent = path.dirname(e)
    if (path.basename(e) === 'bin' && /^v?\d/.test(path.basename(parent))) out.push(parent) // a versioned install (nvm): its lib/ next to bin/
  }
  return [...new Set(out)]
}

/** argv that runs `command` (a shell line, or an argv with no shell) in a sandbox where the Bot's home is the only part of the data folder there is, or undefined when there is no sandbox. */
export function sandboxArgv(ctx: Ctx, agentId: string, command: string | string[], cwd: string): string[] | undefined {
  if (!sandboxAvailable()) return undefined
  const ownerHome = real(os.homedir()), data = real(ctx.cfg.dataRoot), home = path.join(real(botRoot(ctx, agentId)), 'home')
  notInPlace(home) // bwrap would follow a link here
  const hide = [ownerHome, data].filter((p) => p !== '/')
  const a = ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp']
  for (const h of hide) a.push('--tmpfs', h)
  for (const b of toolchainBinds(ownerHome)) a.push('--ro-bind', b, b)
  a.push('--bind', home, home, '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--cap-drop', 'ALL', '--chdir', real(cwd), '--', ...(typeof command === 'string' ? ['/bin/sh', '-c', command] : command))
  return ['bwrap', ...a]
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }
/** Signal the whole group (a detached child leads its own). Only Windows needs another API. */
export function signalGroup(pid: number, sig: NodeJS.Signals): void {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', ...(sig === 'SIGKILL' ? ['/F'] : [])])
    else process.kill(-pid, sig)
  } catch { /* already gone */ }
}

/** `noSandbox`: the server's own clone, as `argv`; only one from a path the owner named outside the home really leaves the sandbox. `ownerEnv`: an action the owner approved, which may need their git/gh sign-in (still no Tabs secrets in the env). */
export interface RunOpts { agentId: string; command: string; cwd: string; bg?: boolean; timeoutMs?: number; noSandbox?: boolean; ownerEnv?: boolean; id?: string; argv?: string[] }

// ---- the one command that may run outside the sandbox: a clone of a path outside the home, as argv, with no shell ----
const CLONE_HEAD = ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', 'clone', '--quiet', '--']
const CLONE_URL = /^(?:https?|ssh|git):\/\/[A-Za-z0-9][^\s\x00-\x1f'"`\\]*$/
const CLONE_NAME = /^\w[\w.-]{0,59}$/
/** The argv of the clone step. */
export const cloneArgv = (source: string, name: string): string[] => [...CLONE_HEAD, source, `repos/${name}`]
/**
 * Is this exactly `git -c core.hooksPath=/dev/null -c protocol.ext.allow=never clone --quiet -- <source> repos/<name>`? The source is an https, ssh or git URL (never one that starts a host with `-`),
 * or, only when `local`, an absolute path (a clone the owner allowed from this computer; a linked computer never gets that). Nothing else may skip the sandbox.
 */
export function isCloneArgv(argv: unknown, local: boolean): argv is string[] {
  if (!Array.isArray(argv) || argv.length !== CLONE_HEAD.length + 2 || argv.some((x) => typeof x !== 'string')) return false
  if (CLONE_HEAD.some((x, i) => argv[i] !== x)) return false
  const src = argv[argv.length - 2] as string, dest = argv[argv.length - 1] as string
  if (!dest.startsWith('repos/') || !CLONE_NAME.test(dest.slice(6))) return false
  if (/(?:\/\/|@)-/.test(src)) return false
  return CLONE_URL.test(src) || (local && /^\/[^\x00-\x1f]*$/.test(src))
}
/** A clone source that the sandbox can reach: a web address, or a path in the Bot's home. */
const inHome = (home: string, source: string): boolean => !path.isAbsolute(source) || under(path.resolve(source), home) || under(real(source), real(home))
export interface RunResult { rec: ProcRec; output: string; exitCode: number | null; timedOut: boolean }

export function tailOf(file: string, bytes = LIMITS.tailBytes): string {
  const t = readTail(file, bytes)
  return t ? redactSecrets((t.cut ? '[earlier output cut]\n' : '') + t.text) : ''
}
/** Where a process's output is kept. The log folder sits beside the Bot's home, spelled here without links (logfile.ts opens nothing else). */
export const logFile = (ctx: Ctx, rec: Pick<ProcRec, 'id' | 'agentId'>): string => path.join(real(botRoot(ctx, rec.agentId)), 'logs', `${rec.id}.log`)

/** Set by remote.ts: where a Bot whose computer lives on another linked computer runs and stops things. Absent means every Bot is local. */
export const remote: { via?: (ctx: Ctx, agentId: string) => string | undefined; run?: (ctx: Ctx, host: string, o: RunOpts, signal?: AbortSignal) => Promise<RunResult>; stop?: (ctx: Ctx, rec: ProcRec, why: string) => boolean } = {}

export async function run(ctx: Ctx, o: RunOpts, signal?: AbortSignal): Promise<RunResult> {
  if (o.noSandbox && !isCloneArgv(o.argv, true)) throw new Error('Only a clone may run outside the sandbox.')
  const host = remote.via?.(ctx, o.agentId)
  if (host && remote.run) return remote.run(ctx, host, o, signal)
  const home = homeOf(ctx, o.agentId)
  const direct = o.noSandbox ? o.argv : undefined // argv, no shell: nothing after the clone's own words can run
  if (direct) resolveIn(home, path.resolve(o.cwd, direct.at(-1)!)) // where the clone lands
  const argv = o.ownerEnv || (direct && !inHome(home, direct.at(-2)!)) ? undefined : sandboxArgv(ctx, o.agentId, direct ?? o.command, o.cwd)
  const id = o.id ?? uid() // a linked origin names the id so its Stop can reach the process before the call returns
  const logPath = logFile(ctx, { id, agentId: o.agentId })
  const fd = createLog(logPath)
  const env = direct && !argv ? { ...scrubbedEnv(home), GIT_CONFIG_GLOBAL: os.devNull } : o.ownerEnv ? { ...scrubbedEnv(home), HOME: os.homedir(), USERPROFILE: os.homedir(), GIT_CONFIG_GLOBAL: undefined, XDG_CONFIG_HOME: undefined, GIT_TERMINAL_PROMPT: '0' } : scrubbedEnv(home)
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv
  const opts = { cwd: argv ? undefined : o.cwd, env: clean, detached: true, stdio: ['ignore', fd, fd] as ['ignore', number, number], windowsHide: true }
  const child = argv ? spawn(argv[0]!, argv.slice(1), opts) : direct ? spawn(direct[0]!, direct.slice(1), opts) : spawn(o.command, { ...opts, shell: true })
  fs.closeSync(fd)
  const rec: ProcRec = { id, agentId: o.agentId, pid: child.pid ?? 0, command: redactSecrets(o.command).slice(0, 2000), cwd: o.cwd, startedAt: Date.now(), status: 'running', bg: !!o.bg, sandbox: argv ? 'bwrap' : 'none' }
  procsOf(ctx).put(rec)
  let timedOut = false
  const finish = (code: number | null, status: ProcRec['status']): ProcRec => {
    const cur = procsOf(ctx).get(id) ?? rec
    if (cur.endedAt) return cur
    return procsOf(ctx).put({ ...cur, status: cur.status === 'stopped' ? 'stopped' : status, exitCode: code, endedAt: Date.now(), ...(timedOut ? { timedOut } : {}) })
  }
  const exited = new Promise<number | null>((res) => {
    child.on('error', () => res(null))
    child.on('exit', (code) => res(code))
  })
  exited.then((code) => { try { finish(code, 'exited'); prune(ctx, o.agentId) } catch { /* the server is shutting down */ } }, () => {})
  if (o.bg) { child.unref(); return { rec: procsOf(ctx).get(id)!, output: '', exitCode: null, timedOut: false } }
  const limit = Math.min(o.timeoutMs ?? 120_000, LIMITS.fgMaxSec * 1000)
  const timer = setTimeout(() => { timedOut = true; stopProc(ctx, id, 'timeout') }, limit)
  const onAbort = () => stopProc(ctx, id, 'aborted')
  signal?.addEventListener('abort', onAbort, { once: true })
  const code = await exited
  clearTimeout(timer)
  signal?.removeEventListener('abort', onAbort)
  const done = finish(code, 'exited')
  return { rec: done, output: tailOf(logPath), exitCode: code, timedOut }
}

/** Explicit stop (the owner's Stop, Wipe, a foreground timeout or the Bot's own computer_stop): TERM to the group, KILL after a grace. */
export function stopProc(ctx: Ctx, id: string, why = 'stop'): boolean {
  const rec = procsOf(ctx).get(id)
  if (!rec || rec.status !== 'running') return false
  procsOf(ctx).put({ ...rec, status: 'stopped' })
  if (rec.host) return remote.stop?.(ctx, rec, why) ?? false
  signalGroup(rec.pid, 'SIGTERM')
  const t = setTimeout(() => signalGroup(rec.pid, 'SIGKILL'), 3000) // the group, even when the leader already exited
  t.unref()
  ctx.audit.log('botcomputer_stop', rec.agentId, { procId: id, why, command: rec.command.slice(0, 200) })
  return true
}
export const stopAll = (ctx: Ctx, agentId: string, why: string): number => procsOf(ctx).list(agentId).filter((r) => stopProc(ctx, r.id, why)).length

export const running = (ctx: Ctx, agentId: string): ProcRec[] => procsOf(ctx).list(agentId).filter((r) => r.status === 'running')

/** Boot and every few minutes: a record whose process is gone (a restart, a crash) is closed; oversized logs are emptied. */
export function reconcile(ctx: Ctx): void {
  for (const r of procsOf(ctx).list()) {
    if (r.host) continue // its pid is on another computer; remote.ts syncs it
    if (r.status === 'running' && !alive(r.pid)) procsOf(ctx).put({ ...r, status: 'exited', endedAt: r.endedAt ?? Date.now() })
    trimLog(logFile(ctx, r), LIMITS.logBytes)
  }
}
function prune(ctx: Ctx, agentId: string): void {
  const done = procsOf(ctx).list(agentId).filter((r) => r.status !== 'running').sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
  for (const r of done.slice(LIMITS.keepRecords)) { procsOf(ctx).del(r.id); try { fs.rmSync(logFile(ctx, r), { force: true }) } catch { /* gone */ } }
}

/** A short read-only command whose output is wanted, not kept: no record, no log file. Same sandbox and env as `run`; killed with its group on timeout. */
export function execQuiet(ctx: Ctx, o: { agentId: string; command: string; cwd: string; timeoutMs?: number; maxBytes?: number }): Promise<{ output: string; exitCode: number | null; timedOut: boolean }> {
  const argv = sandboxArgv(ctx, o.agentId, o.command, o.cwd)
  const clean = Object.fromEntries(Object.entries(scrubbedEnv(homeOf(ctx, o.agentId))).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv
  const opts = { cwd: argv ? undefined : o.cwd, env: clean, detached: true, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], windowsHide: true }
  const child = argv ? spawn(argv[0]!, argv.slice(1), opts) : spawn(o.command, { ...opts, shell: true })
  const max = o.maxBytes ?? 64 * 1024
  let out = '', timedOut = false
  const add = (b: Buffer) => { if (out.length < max) out += b.toString('utf8').slice(0, max - out.length) }
  child.stdout.on('data', add); child.stderr.on('data', add)
  const timer = setTimeout(() => { timedOut = true; signalGroup(child.pid ?? 0, 'SIGKILL') }, o.timeoutMs ?? 30_000)
  return new Promise((res) => {
    child.on('error', () => { clearTimeout(timer); res({ output: '', exitCode: null, timedOut }) })
    child.on('exit', (code) => { clearTimeout(timer); res({ output: redactSecrets(out), exitCode: code, timedOut }) })
  })
}
