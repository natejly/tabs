import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { z } from 'zod'
import { validHost, validUser } from '../sshenv/hosts.js'
import { baseArgs, targetArg } from '../sshenv/ssh.js'
import * as sim from './sim.js'

// Device sources (T3's Settings > Devices > Add source): the simulators the panel and the Bot tools drive can live on this Mac, on another Mac over SSH, in a cloud simulator service, or in a device pool.
// Everything below is built against fakes (a fake ssh and a fake HTTP API in sources.test.ts) and has not been tried against a real host, cloud account or pool. Off until Settings > Devices > "Remote device sources" is on.

export type SourceKind = 'ssh' | 'cloud' | 'pool'
export interface Source {
  id: string; kind: SourceKind; name: string
  host?: string; user?: string; port?: number; installHelpers?: boolean; helpersAt?: number
  apiUrl?: string; tokenSealed?: string; sessionMinutes?: number; idleMinutes?: number; maxSessions?: number
  createdAt: number
}
export const LOCAL = 'local'
export const DEFAULT_CAPS = { sessionMinutes: 30, idleMinutes: 10, maxSessions: 2 } as const // T3's defaults; the session cap runs 1-115 minutes

const mins = z.number().int().min(1).max(115)
const base = { name: z.string().trim().min(1).max(60) }
const cloudBase = { ...base, apiUrl: z.string().trim().max(300).refine(okUrl, 'Use an https address (http only for localhost)'), token: z.string().max(500).optional(), sessionMinutes: mins.default(DEFAULT_CAPS.sessionMinutes), idleMinutes: mins.default(DEFAULT_CAPS.idleMinutes), maxSessions: z.number().int().min(1).max(10).default(DEFAULT_CAPS.maxSessions) }
export const AddSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ssh'), ...base, host: z.string().trim().min(1).max(253).refine(validHost, 'That is not a valid host'), user: z.string().trim().max(64).refine((u) => !u || validUser(u), 'That is not a valid user').optional(), port: z.number().int().min(1).max(65535).optional(), installHelpers: z.boolean().default(true) }),
  z.object({ kind: z.literal('cloud'), ...cloudBase }),
  z.object({ kind: z.literal('pool'), ...cloudBase }),
])
export function okUrl(s: string): boolean {
  try { const u = new URL(s); return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) } catch { return false }
}

/** What the panel, the routes and the Bot tools call. One implementation per source; the local one is the old behaviour. */
export interface Backend {
  list(): Promise<sim.Sim[]>; boot(id: string): Promise<void>; shutdown(id: string): Promise<void>; screenshot(id: string): Promise<Buffer>
  tap(id: string, x: unknown, y: unknown): Promise<void>; swipe(id: string, from: [unknown, unknown], to: [unknown, unknown]): Promise<void>
  text(id: string, t: string): Promise<void>; home(id: string): Promise<void>; lock(id: string): Promise<void>
  tool(id: string, b: sim.ToolBody): Promise<void>; accessibility(id: string): Promise<sim.AxItem[]>; apps(id: string): Promise<{ installed: string[]; running: string[] }>
}
export const simBackend = (run: sim.Run): Backend => ({
  list: () => sim.listSims(run), boot: (id) => sim.boot(id, run), shutdown: (id) => sim.shutdown(id, run), screenshot: (id) => sim.screenshot(id, run),
  tap: (id, x, y) => sim.tap(id, x, y, run), swipe: (id, a, b) => sim.swipe(id, a, b, run), text: (id, t) => sim.typeText(id, t, run), home: (id) => sim.home(id, run), lock: (id) => sim.lock(id, run),
  tool: (id, b) => sim.runTool(id, b, run), accessibility: (id) => sim.accessibility(id, run),
  apps: async (id) => ({ installed: await sim.installedApps(id, run), running: await sim.runningApps(id, run) }),
})

// ---- over SSH: the same simctl and idb command lines, run on the other Mac ----
export interface SshOut { code: number; stdout: Buffer; stderr: string }
/** Test seam: a fake ssh. Gets the full argv after `ssh`. */
export const hooks: { ssh?: (argv: string[], timeoutMs: number) => Promise<SshOut> } = {}
const CONTROL = `/tmp/bh-ssh-${process.getuid?.() ?? 0}`
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const realSsh = (argv: string[], timeoutMs: number): Promise<SshOut> => new Promise((resolve) => {
  mkdirSync(CONTROL, { recursive: true, mode: 0o700 })
  const p = spawn('ssh', argv, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const out: Buffer[] = []; let err = '', n = 0
  const t = setTimeout(() => { try { process.kill(-p.pid!) } catch { p.kill() } }, timeoutMs)
  p.stdout.on('data', (d: Buffer) => { if ((n += d.length) < 64 << 20) out.push(d) })
  p.stderr.on('data', (d) => { if (err.length < 1e5) err += d })
  p.on('error', (e) => { clearTimeout(t); resolve({ code: 127, stdout: Buffer.alloc(0), stderr: err + e.message }) })
  p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: err }) })
})
const PATH = 'PATH=/opt/homebrew/bin:/usr/local/bin:$PATH' // a non-login ssh shell has no Homebrew on its path
const target = (s: Source) => ({ host: s.host ?? '', ...(s.user ? { user: s.user } : {}), ...(s.port ? { port: s.port } : {}) })
async function sshScript(s: Source, script: string, timeoutMs = 30_000): Promise<SshOut> {
  // key authentication only (BatchMode): a password question has no place to be answered from the device panel
  return (hooks.ssh ?? realSsh)([...baseArgs(CONTROL, true, true), ...targetArg(target(s)), `${PATH}; ${script}`], timeoutMs)
}
const TOOLS = /^(xcrun|idb|osascript)$/
/** A `Run` that executes on the host: only the three tools sim.ts uses, every argument quoted. */
export const sshRun = (s: Source): sim.Run => async (cmd, args) => {
  if (!TOOLS.test(cmd)) throw new Error('Not a device tool')
  const r = await sshScript(s, [cmd, ...args].map(shq).join(' '))
  if (r.code === 0) return r.stdout
  if (r.code === 127 && /not found/i.test(r.stderr)) throw new Error(`ENOENT: ${cmd} is not installed on ${s.host}`)
  throw new Error(r.stderr.trim().split('\n').pop() || `ssh exited ${r.code}`)
}

export interface Check { name: string; ok: boolean; detail: string }
export interface Versions { ssh?: string; node?: string; npm?: string; xcode?: string; simctl?: string; idb?: string; helpers?: string }
const PROBE = 'echo ssh=ok; echo node=$(node -v 2>/dev/null); echo npm=$(npm -v 2>/dev/null); echo xcode=$(xcrun --version 2>/dev/null | head -1); echo simctl=$(xcrun simctl help >/dev/null 2>&1 && echo yes); echo idb=$(idb --version 2>/dev/null | head -1)'
const nodeOk = (v: string | undefined): boolean => { const m = /^v?(\d+)\.(\d+)/.exec(v ?? ''); return !!m && (Number(m[1]) > 22 || (Number(m[1]) === 22 && Number(m[2]) >= 12)) }
/** The probe's `key=value` lines as the checks the connection test shows (T3: SSH, Node 22.12+, npm, SDK tools). */
export function parseProbe(text: string): { checks: Check[]; versions: Versions } {
  const kv: Record<string, string> = {}
  for (const l of text.split('\n')) { const i = l.indexOf('='); if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim() }
  const v: Versions = { ...(kv.ssh === 'ok' ? { ssh: 'ok' } : {}), ...(kv.node ? { node: kv.node } : {}), ...(kv.npm ? { npm: kv.npm } : {}), ...(kv.xcode ? { xcode: kv.xcode } : {}), ...(kv.idb ? { idb: kv.idb } : {}) }
  return { versions: v, checks: [
    { name: 'SSH', ok: kv.ssh === 'ok', detail: kv.ssh === 'ok' ? 'Connected' : 'Could not connect' },
    { name: 'Node 22.12 or newer', ok: nodeOk(kv.node), detail: kv.node || 'Not found' },
    { name: 'npm', ok: !!kv.npm, detail: kv.npm || 'Not found' },
    { name: 'Xcode simulator tools', ok: kv.simctl === 'yes', detail: kv.simctl === 'yes' ? (kv.xcode || 'simctl found') : 'xcrun simctl not found' },
    { name: 'idb (taps and typing)', ok: !!kv.idb, detail: kv.idb || 'Not installed; the first listing can install it' },
  ] }
}
export async function testSsh(s: Source): Promise<{ ok: boolean; checks: Check[]; versions: Versions; error?: string }> {
  const r = await sshScript(s, PROBE, 45_000)
  if (r.code !== 0 && !r.stdout.length) return { ok: false, checks: parseProbe('').checks, versions: {}, error: r.stderr.trim().split('\n').pop() || `ssh exited ${r.code}` }
  const p = parseProbe(r.stdout.toString())
  return { ok: p.checks.slice(0, 4).every((c) => c.ok), ...p }
}
/** First listing: put idb on the host when it is missing (T3 installs its device helpers on first use). Once per source; a failure is reported, not retried on every listing. */
export async function ensureHelpers(s: Source): Promise<{ installed: boolean; error?: string }> {
  if (s.helpersAt || s.installHelpers === false) return { installed: false }
  const have = await sshScript(s, 'command -v idb >/dev/null 2>&1 && echo yes')
  if (have.stdout.toString().trim() === 'yes') return { installed: false }
  const r = await sshScript(s, 'brew install facebook/fb/idb-companion && (pipx install fb-idb || pip3 install --user fb-idb)', 10 * 60_000)
  return r.code === 0 ? { installed: true } : { installed: false, error: r.stderr.trim().split('\n').pop() || 'Installing idb failed' }
}

// ---- cloud simulators and pools: one small REST API (GET /devices, POST/DELETE /devices/:id/session, GET /devices/:id/screenshot, POST /devices/:id/input, GET /version) ----
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>
export const netHooks: { fetch?: Fetch } = {}
const unsupported = () => Promise.reject(new Error('Not available on cloud devices'))

export interface Running { startedAt: number; lastInput: number; caps: Caps; end(): Promise<void> }
export type Caps = { sessionMinutes: number; idleMinutes: number; maxSessions: number }
/** Session and idle caps for cloud simulators (T3: session 1-115 min, idle, and a limit on how many run at once). */
export class SessionCaps {
  private m = new Map<string, Running>()
  private timer?: NodeJS.Timeout
  constructor(private now: () => number = Date.now) {}
  count(src: string): number { return [...this.m.keys()].filter((k) => k.startsWith(`${src}\0`)).length }
  start(src: string, dev: string, caps: Caps, end: () => Promise<void>): void {
    const k = `${src}\0${dev}`
    if (!this.m.has(k) && this.count(src) >= caps.maxSessions) throw new Error(`This source allows ${caps.maxSessions} open ${caps.maxSessions === 1 ? 'device' : 'devices'} at once. Close one first.`)
    const t = this.now(); this.m.set(k, { startedAt: t, lastInput: t, caps, end })
    if (!this.timer) { this.timer = setInterval(() => void this.sweep(), 30_000); this.timer.unref() }
  }
  touch(src: string, dev: string): void { const r = this.m.get(`${src}\0${dev}`); if (r) r.lastInput = this.now() }
  drop(src: string, dev: string): void { this.m.delete(`${src}\0${dev}`); if (!this.m.size && this.timer) { clearInterval(this.timer); this.timer = undefined } }
  /** Ends every session past its session or idle cap; returns the keys it ended. */
  async sweep(): Promise<string[]> {
    const t = this.now(), done: string[] = []
    for (const [k, r] of [...this.m]) {
      if (t - r.startedAt >= r.caps.sessionMinutes * 60_000 || t - r.lastInput >= r.caps.idleMinutes * 60_000) { this.drop(...(k.split('\0') as [string, string])); done.push(k); await r.end().catch(() => undefined) }
    }
    return done
  }
}
export const capsOf = (s: Source): Caps => ({ sessionMinutes: s.sessionMinutes ?? DEFAULT_CAPS.sessionMinutes, idleMinutes: s.idleMinutes ?? DEFAULT_CAPS.idleMinutes, maxSessions: s.maxSessions ?? DEFAULT_CAPS.maxSessions })

const DEV = /^[A-Za-z0-9._:-]{1,80}$/
export const remoteIdOf = (s: unknown): string => { if (typeof s !== 'string' || !DEV.test(s)) throw new Error('Not a device id'); return s }

export function restBackend(s: Source, token: string | undefined, caps: SessionCaps): Backend {
  const f: Fetch = netHooks.fetch ?? ((u, i) => fetch(u, { ...i, signal: AbortSignal.timeout(30_000) }))
  const root = (s.apiUrl ?? '').replace(/\/+$/, '')
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await f(`${root}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'The service refused the token' : `The service answered ${r.status}`)
    return r
  }
  const end = (id: string) => async () => { await call(`/devices/${remoteIdOf(id)}/session`, 'DELETE').catch(() => undefined) }
  const input = async (id: string, b: object) => { const d = remoteIdOf(id); caps.touch(s.id, d); await call(`/devices/${d}/input`, 'POST', b) }
  return {
    async list() {
      await caps.sweep()
      const d = (await (await call('/devices')).json()) as { id: string; name: string; os?: string; physical?: boolean; running?: boolean }[]
      return (Array.isArray(d) ? d : []).filter((x) => DEV.test(String(x.id))).map((x) => ({ udid: x.id, name: x.physical ? `${x.name} (phone)` : String(x.name), os: String(x.os ?? ''), state: x.running ? 'Booted' : 'Shutdown', booted: x.running === true }))
    },
    async boot(id) { const d = remoteIdOf(id); caps.start(s.id, d, capsOf(s), end(d)); try { await call(`/devices/${d}/session`, 'POST', { maxMinutes: capsOf(s).sessionMinutes }) } catch (e) { caps.drop(s.id, d); throw e } },
    async shutdown(id) { const d = remoteIdOf(id); caps.drop(s.id, d); await end(d)() },
    async screenshot(id) { return Buffer.from(await (await call(`/devices/${remoteIdOf(id)}/screenshot`)).arrayBuffer()) },
    tap: async (id, x, y) => input(id, { t: 'tap', x: frac(x), y: frac(y) }),
    swipe: async (id, a, b) => input(id, { t: 'swipe', x: frac(a[0]), y: frac(a[1]), x2: frac(b[0]), y2: frac(b[1]) }),
    text: (id, t) => input(id, { t: 'text', text: t.slice(0, 500) }),
    home: (id) => input(id, { t: 'home' }), lock: (id) => input(id, { t: 'lock' }),
    tool: unsupported, accessibility: unsupported, apps: unsupported,
  }
}
const frac = (n: unknown): number => { const v = Number(n); if (!(v >= 0 && v <= 1)) throw new Error('x and y are fractions from 0 to 1 of the screenshot'); return v }

/** "Check versions": what the source's device tools report. */
export async function checkVersions(s: Source | null, token: string | undefined, local: sim.Run): Promise<Versions> {
  if (!s) {
    const one = (cmd: string, args: string[]) => local(cmd, args).then((b) => b.toString().split('\n')[0]!.trim(), () => undefined)
    const [xcode, idb] = await Promise.all([one('xcrun', ['--version']), one('idb', ['--version'])])
    return { ...(xcode ? { xcode } : {}), ...(idb ? { idb } : {}) }
  }
  if (s.kind === 'ssh') return (await testSsh(s)).versions
  const r = await (netHooks.fetch ?? fetch)(`${(s.apiUrl ?? '').replace(/\/+$/, '')}/version`, { headers: token ? { authorization: `Bearer ${token}` } : {} } as never)
  if (!r.ok) throw new Error(`The service answered ${r.status}`)
  const j = (await r.json()) as { version?: unknown; helpers?: unknown }
  return { ...(j.version ? { helpers: String(j.version) } : {}) }
}
