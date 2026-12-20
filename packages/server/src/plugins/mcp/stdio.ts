import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redact, rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { parseSecretRef } from '@boathouse/protocol'
import { derefSecret } from '../secrets/providers.js'
import { errMsg, HttpError, tailOf } from '../../util.js'
import { installPrefixes, sandboxArgv, sandboxAvailable, SANDBOX_EXEC, type Grant } from './sandbox.js'

/**
 * Local-command MCP servers. Only the owner can create one (index.ts routes); this file runs them: an empty environment,
 * HOME in a per-server scratch dir, a seatbelt around them (sandbox.ts) unless the owner ticked "Run without sandbox",
 * one process per server, restart with backoff, and no orphans.
 */
export interface StdioConfig {
  command: string
  args: string[]
  /** name -> AES-GCM sealed value (secrets.ts): never plaintext in the store, never returned by the API. */
  env: Record<string, string>
  cwd?: string
  folders: Grant[]
  /** The owner's explicit "Run without sandbox on this Mac". Absent = sandboxed. */
  unsandboxed?: boolean
}

/** Tunable for tests. */
export const stdioLimits = { maxRestarts: 3, backoffMs: [1000, 3000, 9000], stableMs: 60_000, idleMs: 15 * 60_000, killMs: 1000, logBytes: 256 * 1024, maxMessage: 8 * 1024 * 1024 }

const sizeWord = (n: number): string => (n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${Math.round(n / 1024)} KB`)
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
const covers = (a: string, b: string): boolean => { const r = path.relative(a, b); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const str = (v: unknown, max: number, what: string): string => {
  if (typeof v !== 'string' || v.length > max || /[\0\r\n]/.test(v)) throw new HttpError(400, `${what} is not valid`)
  return v
}

export const scratchDir = (ctx: Ctx, id: string): string => path.join(real(ctx.cfg.dataRoot), 'mcp-scratch', id)
const logFile = (ctx: Ctx, id: string): string => path.join(ctx.cfg.dataRoot, 'logs', `mcp-${id}.log`)

/** Validate the owner's form and seal its env values. `old` supplies the sealed value for a name sent as null/absent (edit keeps secrets the form never shows). */
export function parseStdio(ctx: Ctx, v: unknown, old?: StdioConfig): StdioConfig {
  const i = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const command = str(i.command, 500, 'The command').trim()
  if (!command) throw new HttpError(400, 'Enter the command to run')
  const rawArgs = i.args === undefined ? [] : i.args
  if (!Array.isArray(rawArgs) || rawArgs.length > 100) throw new HttpError(400, 'Arguments must be a list (at most 100)')
  const args = rawArgs.map((a) => str(a, 4000, 'An argument'))
  const rawEnv = i.env === undefined ? {} : i.env
  if (!rawEnv || typeof rawEnv !== 'object' || Array.isArray(rawEnv) || Object.keys(rawEnv).length > 50) throw new HttpError(400, 'Environment variables must be name/value pairs (at most 50)')
  const env: Record<string, string> = {}
  for (const [k, val] of Object.entries(rawEnv)) {
    if (!ENV_NAME.test(k)) throw new HttpError(400, `"${k}" is not a valid variable name`)
    if (val == null) { if (old?.env[k]) env[k] = old.env[k]; continue }
    env[k] = seal(ctx.cfg.dataRoot, str(val, 8000, `The value of ${k}`))
  }
  const root = real(ctx.cfg.dataRoot)
  const folders: Grant[] = []
  const rawFolders = i.folders === undefined ? [] : i.folders
  if (!Array.isArray(rawFolders) || rawFolders.length > 20) throw new HttpError(400, 'Folder access must be a list (at most 20)')
  for (const f of rawFolders) {
    const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>
    const p = str(o.path, 1000, 'A folder path')
    if (!path.isAbsolute(p) || !isDir(p)) throw new HttpError(400, `Folder not found: ${p}`)
    const rp = real(p)
    if (rp === '/') throw new HttpError(400, 'Giving access to the whole disk is not allowed')
    if (covers(rp, root) || covers(root, rp)) throw new HttpError(400, "That folder holds or is inside Tabs's own data and cannot be shared with a server")
    if (!folders.some((x) => x.path === rp && x.write === (o.write === true))) folders.push({ path: rp, write: o.write === true })
  }
  const cwd = i.cwd === undefined || i.cwd === '' || i.cwd === null ? undefined : str(i.cwd, 1000, 'The working folder')
  if (cwd && (!path.isAbsolute(cwd) || !isDir(cwd))) throw new HttpError(400, `Working folder not found: ${cwd}`)
  if (cwd && !folders.some((g) => covers(g.path, real(cwd)))) throw new HttpError(400, 'The working folder must be inside a folder you gave access to')
  return { command, args, env, ...(cwd ? { cwd: real(cwd) } : {}), folders, ...(i.unsandboxed === true ? { unsandboxed: true } : {}) }
}

const SEARCH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', path.join(os.homedir(), '.local/bin'), path.join(os.homedir(), '.cargo/bin')]
const executable = (f: string): boolean => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile() } catch { return false } }
/** A bare name is looked up in the server's PATH and the usual install folders; a path must be absolute. Returns the file that will run. */
export function resolveCommand(command: string): string {
  if (command.includes('/')) {
    if (!path.isAbsolute(command)) throw new Error('Use the full path to the program, or just its name (npx, uvx, node)')
    if (!executable(command)) throw new Error(`${command} is not an executable file`)
    return command
  }
  for (const d of [...(process.env.PATH ?? '').split(':').filter(Boolean), ...SEARCH]) { const f = path.join(d, command); if (executable(f)) return f }
  throw new Error(`Could not find "${command}" on this Mac. Use its full path.`)
}

/** What the owner sees and approves: the exact program and arguments (a secret pasted into an argument is hidden). */
export const commandLine = (c: StdioConfig): string => redact([c.command, ...c.args].map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' '))

export interface Plan { file: string; argv: string[]; env: Record<string, string>; cwd: string; sandboxed: boolean }
/** The spawn plan: refuses (throws) rather than run unsandboxed without the owner's switch. */
export function plan(ctx: Ctx, id: string, c: StdioConfig): Plan {
  const sandboxed = !c.unsandboxed
  if (sandboxed && !sandboxAvailable()) throw new Error('This computer cannot sandbox a local program (it needs macOS). Open the server in Apps and tick "Run without sandbox on this Mac" only if you trust it, or remove it.')
  const cmd = resolveCommand(c.command)
  const scratch = scratchDir(ctx, id)
  fs.mkdirSync(path.join(scratch, 'tmp'), { recursive: true, mode: 0o700 })
  const user: Record<string, string> = {}
  for (const [k, sealed] of Object.entries(c.env)) { const v = open(ctx.cfg.dataRoot, sealed); rememberSecret(v); user[k] = v }
  const bin = path.dirname(cmd)
  // empty env + PATH, HOME (scratch, so config and caches never land in the owner's home), TMPDIR, LANG + the owner's variables. Never process.env.
  const env = { PATH: [...new Set([bin, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])].join(':'), HOME: scratch, TMPDIR: path.join(scratch, 'tmp'), LANG: 'en_US.UTF-8', ...user }
  const cwd = c.cwd ?? scratch
  if (!sandboxed) return { file: cmd, argv: c.args, env, cwd, sandboxed }
  const folders = c.folders.filter((g) => isDir(g.path)).map((g) => ({ ...g, path: real(g.path) }))
  const argv = [...sandboxArgv({ scratch, prefixes: installPrefixes(cmd), folders, denyPort: ctx.cfg.port }), cmd, ...c.args]
  return { file: SANDBOX_EXEC, argv, env, cwd, sandboxed }
}

// ---- log: one rotating file per server (current + .1), capped, secrets scrubbed ----
function appendLog(ctx: Ctx, id: string, text: string): void {
  try {
    const f = logFile(ctx, id)
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 })
    const line = redact(text)
    if (fs.existsSync(f) && fs.statSync(f).size + line.length > stdioLimits.logBytes) fs.renameSync(f, `${f}.1`)
    fs.appendFileSync(f, line, { mode: 0o600 })
  } catch { /* a log write must not break the server */ }
}
/** The end of the server's log for the owner (redacted again on the way out). */
export function readLog(ctx: Ctx, id: string, n = 20_000): string {
  try { return redact(tailOf(fs.readFileSync(logFile(ctx, id), 'utf8'), n)) } catch { return '' }
}

// ---- supervision ----
export type StdioState = 'idle' | 'starting' | 'running' | 'backoff' | 'stopped'
interface Sup { state: StdioState; attempts: number; reason?: string; tail: string; startedAt?: number; pid?: number; timer?: NodeJS.Timeout; lastUse: number }
const sups = new CtxWeakMap<Map<string, Sup>>()
export function sup(ctx: Ctx, id: string): Sup {
  let m = sups.get(ctx)
  if (!m) sups.set(ctx, (m = new Map()))
  let s = m.get(id)
  if (!s) m.set(id, (s = { state: 'idle', attempts: 0, tail: '', lastUse: Date.now() }))
  return s
}
export const stdioStatus = (ctx: Ctx, id: string): { state: StdioState; reason?: string; pid?: number; since?: number; tail?: string } => {
  const s = sup(ctx, id)
  return { state: s.state, ...(s.reason ? { reason: s.reason } : {}), ...(s.pid && s.state === 'running' ? { pid: s.pid } : {}), ...(s.startedAt && s.state === 'running' ? { since: s.startedAt } : {}), ...(s.state === 'stopped' || s.state === 'backoff' ? { tail: redact(s.tail) } : {}) }
}
export const touch = (ctx: Ctx, id: string): void => { sup(ctx, id).lastUse = Date.now() }
export const idleFor = (ctx: Ctx, id: string): number => Date.now() - sup(ctx, id).lastUse
export function forgetSup(ctx: Ctx, id: string): void { const s = sup(ctx, id); clearTimeout(s.timer); sups.get(ctx)?.delete(id) }
/** Owner pressed Restart: forget the failure history so the next connect starts clean. */
export function resetSup(ctx: Ctx, id: string): void { const s = sup(ctx, id); clearTimeout(s.timer); s.timer = undefined; s.state = 'idle'; s.attempts = 0; s.reason = undefined }
/** Throws when the server is stopped (the owner must restart it). */
export function assertStartable(ctx: Ctx, id: string, name: string): void {
  const s = sup(ctx, id)
  if (s.state === 'stopped') throw new Error(`${name} is stopped after repeated crashes${s.reason ? ` (${s.reason})` : ''}. The owner can restart it in Apps.`)
  clearTimeout(s.timer); s.timer = undefined
}
/** A deliberate stop (remove, review, idle) is not a failure. */
export function idleStdio(ctx: Ctx, id: string): void { const s = sup(ctx, id); if (s.state === 'running' || s.state === 'starting') s.state = 'idle' }
export function started(ctx: Ctx, id: string): void { const s = sup(ctx, id); s.state = 'running'; s.reason = undefined }

export interface Hooks { gone(): void; retry(): void }
/** A process ended (or never came up) when nobody asked it to: count it, back off, or give up. */
export function crashed(ctx: Ctx, id: string, reason: string, h: Hooks): void {
  const s = sup(ctx, id)
  if (s.state === 'stopped') return
  h.gone()
  if (s.startedAt && Date.now() - s.startedAt >= stdioLimits.stableMs) s.attempts = 0
  s.startedAt = undefined
  s.pid = undefined
  s.attempts++
  s.reason = s.attempts > stdioLimits.maxRestarts ? reason : `${reason}; restarting`
  if (s.attempts > stdioLimits.maxRestarts) {
    s.state = 'stopped'
    ctx.audit.log('mcp_stopped', undefined, { id, attempts: s.attempts, reason })
    return
  }
  s.state = 'backoff'
  clearTimeout(s.timer)
  s.timer = setTimeout(() => { s.timer = undefined; h.retry() }, stdioLimits.backoffMs[Math.min(s.attempts, stdioLimits.backoffMs.length) - 1] ?? 9000)
  s.timer.unref()
}

// ---- the transport: spawn in its own process group, kill the group, never orphan ----
// sh watchdog (outside the sandbox and the group): when Boathouse dies without cleaning up (kill -9, crash) it kills the server's group.
const REAPER = 'p=$1; g=$2; while kill -0 "$p" 2>/dev/null && kill -0 -- "-$g" 2>/dev/null; do sleep 1; done; if ! kill -0 "$p" 2>/dev/null; then kill -TERM -- "-$g" 2>/dev/null; sleep 1; kill -KILL -- "-$g" 2>/dev/null; fi'

class ProcTransport implements Transport {
  onclose?: () => void
  onerror?: (e: Error) => void
  onmessage?: (m: JSONRPCMessage) => void
  private proc?: ChildProcess
  private reaper?: ChildProcess
  private buf = new ReadBuffer({ maxBufferSize: stdioLimits.maxMessage })
  /** Set when the server sent a message with no end in sight: the process is stopped and this is the reason shown. */
  private tooBig = false
  private exited?: Promise<void>
  intentional = false
  /** crashed() already ran for this process (so a failed connect does not count it twice). */
  reported = false
  constructor(private ctx: Ctx, private id: string, private p: Plan, private hooks?: Hooks) {}

  get pid(): number | undefined { return this.proc?.pid }

  async start(): Promise<void> {
    const { ctx, id } = this
    // a variable whose value is a secret-provider reference is read now, only into this process's environment (never stored)
    const env = { ...this.p.env }
    for (const [k, v] of Object.entries(env)) if (parseSecretRef(v)) { env[k] = await derefSecret(ctx, v); rememberSecret(env[k]!) }
    const p = { ...this.p, env }
    const sp = this.hooks ? sup(ctx, id) : undefined
    return new Promise((resolve, reject) => {
      const proc = (this.proc = spawn(p.file, p.argv, { cwd: p.cwd, env: p.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false }))
      this.exited = new Promise((res) => proc.once('close', () => res()))
      proc.once('error', (e) => { reject(e); this.onerror?.(e) })
      proc.once('spawn', () => {
        if (proc.pid) {
          this.reaper = spawn('/bin/sh', ['-c', REAPER, 'reaper', String(process.pid), String(proc.pid)], { detached: true, stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } })
          this.reaper.on('error', () => {})
          this.reaper.unref()
          if (sp) { sp.pid = proc.pid; sp.startedAt = Date.now() }
        }
        resolve()
      })
      proc.stdout!.on('data', (d: Buffer) => {
        if (this.tooBig) return
        try { this.buf.append(d) } catch {
          this.tooBig = true // memory stays bounded: drop what was read and stop the server (the close handler reports why)
          this.buf.clear()
          this.killGroup('SIGKILL')
          this.onerror?.(new Error(`The server sent a message larger than ${sizeWord(stdioLimits.maxMessage)} and was stopped`))
          return
        }
        for (;;) { try { const m = this.buf.readMessage(); if (!m) break; this.onmessage?.(m) } catch (e) { this.onerror?.(e as Error); break } }
      })
      proc.stderr!.on('data', (d: Buffer) => { const t = d.toString('utf8'); appendLog(ctx, id, t); if (sp) sp.tail = tailOf(sp.tail + t, 4000) })
      proc.stdin!.on('error', () => {}) // the process may already be gone
      proc.once('close', (code, signal) => {
        try { this.reaper?.kill('SIGKILL') } catch { /* gone */ }
        const why = this.tooBig ? `sent a message larger than ${sizeWord(stdioLimits.maxMessage)} and was stopped` : signal ? `killed by ${signal}` : `exited with code ${code}`
        appendLog(ctx, id, `\n[boathouse] server ${why}\n`)
        if (!this.intentional && this.hooks && !this.reported) { this.reported = true; crashed(ctx, id, why, this.hooks) }
        this.onclose?.()
      })
    })
  }

  send(m: JSONRPCMessage): Promise<void> {
    return new Promise((res, rej) => {
      if (!this.proc?.stdin?.writable) return rej(new Error('The server is not running'))
      this.proc.stdin.write(serializeMessage(m), (e) => (e ? rej(e) : res()))
    })
  }

  private killGroup(sig: NodeJS.Signals): void { const pid = this.proc?.pid; if (pid) try { process.kill(-pid, sig) } catch { /* already gone */ } }

  /** stdin EOF, SIGTERM to the group, SIGKILL after killMs: well inside the registry's 3 s stop cap. */
  async close(): Promise<void> {
    this.intentional = true
    const proc = this.proc
    if (!proc || !this.exited) return
    try { proc.stdin?.end() } catch { /* gone */ }
    this.killGroup('SIGTERM')
    const wait = (ms: number) => new Promise<boolean>((res) => { const t = setTimeout(() => res(false), ms); void this.exited!.then(() => { clearTimeout(t); res(true) }) })
    if (!(await wait(stdioLimits.killMs))) { this.killGroup('SIGKILL'); await wait(1000) }
    this.killGroup('SIGKILL') // grandchildren the server left behind in the group
  }
}

/** A transport for one server. `hooks` present = supervised (the live session); absent = a one-off look (add flow). */
export function stdioTransport(ctx: Ctx, id: string, c: StdioConfig, hooks?: Hooks): ProcTransport {
  let p: Plan
  try { p = plan(ctx, id, c) } catch (e) { throw new Error(errMsg(e)) }
  if (hooks) sup(ctx, id).state = 'starting'
  return new ProcTransport(ctx, id, p, hooks)
}
export type { ProcTransport }

export function removeScratch(ctx: Ctx, id: string): void {
  fs.rmSync(scratchDir(ctx, id), { recursive: true, force: true })
  for (const f of [logFile(ctx, id), `${logFile(ctx, id)}.1`]) fs.rmSync(f, { force: true })
}
