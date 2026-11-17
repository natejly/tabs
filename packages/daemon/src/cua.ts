import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import net from 'node:net'
import type { DesktopHelperInfo } from '@boathouse/protocol'
import { userTempDir } from './desktop.js'

// Client for the "Boathouse Computer Use" helper (packages/desktop/native/computeruse). The helper is its own LaunchServices-launched
// app so Accessibility / Screen Recording belong to it, not to Boathouse or a terminal. The daemon installs a copy under Application
// Support, verifies it, launches it with `open`, and sends one JSON line per connection. Contract: docs/shipping.md.

const APP_NAME = 'Boathouse Computer Use.app'
const EXE = 'boathouse-computeruse'
const BUNDLE_ID = 'com.natejly.boathouse.computeruse'
const QUIT_WAIT_MS = 3000
const LAUNCH_WAIT_MS = 5000
const REQUEST_GUARD_MS = 45_000 // the helper's own run timeout is 30 s
const MAX_LINE = 80 * 1024 * 1024 // a screenshot as base64 sits inside stdout (the helper caps it at 64 MB)
const BACKOFF_MIN = 2000
const BACKOFF_MAX = 60_000

export type CuaResult = { ok: true; exitCode: number | null; stdout: string } | { ok: false; message: string }
export interface Cua {
  /** True when the helper bundle ships with this daemon (packaged app, or a dev build). */
  available(): boolean
  request(argv: string[], signal: AbortSignal): Promise<CuaResult>
  /** The newest ping. */
  info(): DesktopHelperInfo | undefined
}

export interface ExecResult { code: number; stdout: string; stderr: string }
/** Everything that touches the Mac is injectable: tests run with no codesign, ditto, open or real helper. */
export interface CuaDeps {
  exec(file: string, args: string[]): Promise<ExecResult>
  now(): number
  sleep(ms: number): Promise<void>
  alive(pid: number): boolean
  kill(pid: number): void
  uid: number | undefined
  /** Source bundle to install from, or undefined when none ships. */
  sourceApp(): string | undefined
  home(): string // ComputerUse dir holding the installed copy
  sockPath(): string
  /** Outermost .app containing the running daemon, when it is the packaged app. */
  hostApp(): string | undefined
}

const run = (file: string, args: string[]): Promise<ExecResult> => new Promise((resolve) => {
  execFile(file, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0
    resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
  })
})

/** Packaged: Resources/bin. Dev: the repo's build output. BOATHOUSE_CUA_APP overrides (tests). A packaged daemon never falls back to the repo path. */
export function sourceApp(env = process.env): string | undefined {
  // A packaged daemon ignores the overrides: `launchctl setenv` must not redirect the install.
  const p = (env.BOATHOUSE_RESOURCES ? undefined : env.BOATHOUSE_CUA_APP) ?? (env.BOATHOUSE_RESOURCES ? join(env.BOATHOUSE_RESOURCES, 'bin', APP_NAME) : join(import.meta.dirname, '../../desktop/resources/native', APP_NAME))
  return existsSync(join(p, 'Contents/MacOS', EXE)) ? p : undefined
}

export const cuaHome = (env = process.env): string => (env.BOATHOUSE_RESOURCES ? undefined : env.BOATHOUSE_CUA_HOME) ?? join(homedir(), 'Library/Application Support/Boathouse/ComputerUse')

export function defaultDeps(): CuaDeps {
  return {
    exec: run,
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    alive: (pid) => { try { process.kill(pid, 0); return true } catch { return false } },
    kill: (pid) => { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } },
    uid: process.getuid?.(),
    sourceApp: () => sourceApp(),
    home: () => cuaHome(),
    sockPath: () => join(userTempDir(), 'boathouse-cua', 'cua.sock'), // same cached getconf as the state dir
    hostApp: () => process.env.BOATHOUSE_RESOURCES ? /^(.*?\.app)\//.exec(process.execPath)?.[1] : undefined,
  }
}

const exePath = (app: string) => join(app, 'Contents/MacOS', EXE)
/** The helper's requirement from the host app's own designated requirement (`codesign -d -r-`): same signer (leaf certificate for a self-signed identity, anchor + OU for Developer ID), helper's bundle id. Ad-hoc or unsigned host: undefined. */
export function helperRequirement(hostDr: string | undefined): string | undefined {
  const m = hostDr && /designated => (.+)/.exec(hostDr)
  if (!m) return undefined
  const req = m[1]!.trim()
  if (!/\b(certificate|anchor)\b/.test(req)) return undefined // `cdhash H"..."` is ad-hoc: nothing stable to pin
  const id = `identifier "${BUNDLE_ID}"`
  return /\bidentifier\s+("[^"]*"|[^\s)]+)/.test(req) ? req.replace(/\bidentifier\s+("[^"]*"|[^\s)]+)/, id) : `${id} and (${req})`
}

interface Ident { version?: string; hash: string }
interface Ping { ok: true; pid: number; version?: string; accessibility: boolean; screen: boolean; locked: boolean }

/** One JSON line out, one back. Abort or any socket error before the reply line rejects. */
function call(sock: string, req: unknown, signal?: AbortSignal, guardMs = REQUEST_GUARD_MS): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'))
    const c = net.connect(sock)
    let buf = ''
    let done = false
    const end = (e?: Error, v?: Record<string, unknown>) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      c.destroy()
      e ? reject(e) : resolve(v!)
    }
    const onAbort = () => end(new Error('Cancelled')) // closing the socket makes the helper kill its child
    const timer = setTimeout(() => end(new Error('Computer Use helper did not answer')), guardMs)
    signal?.addEventListener('abort', onAbort)
    c.setEncoding('utf8')
    c.on('connect', () => c.write(`${JSON.stringify(req)}\n`))
    c.on('data', (d: string) => {
      buf += d
      if (buf.length > MAX_LINE) return end(new Error('Computer Use helper reply too large'))
      const i = buf.indexOf('\n')
      if (i < 0) return
      try { end(undefined, JSON.parse(buf.slice(0, i)) as Record<string, unknown>) } catch { end(new Error('Computer Use helper sent an unreadable reply')) }
    })
    c.on('error', (e) => end(e))
    c.on('close', () => end(new Error('Computer Use helper stopped')))
  })
}

const WHY: Record<string, string> = {
  locked: 'The Mac is locked, so Boathouse Computer Use will not act.',
  accessibility: 'Boathouse Computer Use needs Accessibility: System Settings > Privacy & Security > Accessibility.',
  bad_argv: 'Boathouse Computer Use refused that command.',
  timeout: 'Boathouse Computer Use timed out.',
  spawn: 'Boathouse Computer Use could not start agent-desktop.',
  unsigned: 'Boathouse Computer Use only runs from a signed Boathouse build (see docs/shipping.md).',
  tampered: 'Boathouse Computer Use refused a modified agent-desktop binary; it will be reinstalled.',
}

export function createCua(over: Partial<CuaDeps> = {}): Cua {
  const d: CuaDeps = { ...defaultDeps(), ...over }
  let last: Ping | undefined
  let req: string | undefined | null = null // the pinned requirement; null = not asked yet
  let heal = false // the helper reported a tampered agent-desktop: reinstall on the next request
  let installChecked = false
  let verifiedPid = 0
  let failures = 0
  let retryAt = 0
  let lastError = ''
  let launching: Promise<void> | undefined
  const prompted = new Set<string>()

  const app = () => join(d.home(), APP_NAME)
  const sock = () => d.sockPath()

  async function requirement(): Promise<string | undefined> {
    if (req !== null) return req
    req = undefined
    const host = d.hostApp()
    if (host) { const r = await d.exec('/usr/bin/codesign', ['-d', '-r-', host]); req = helperRequirement(r.stdout + r.stderr) }
    return req
  }

  /** Strict, deep, and (when Boathouse itself is signed) pinned to Boathouse's signer + the helper's bundle id. Never trusts a bundle that only claims a signature. */
  async function verify(path: string, what: string): Promise<void> {
    const v = await d.exec('/usr/bin/codesign', ['--verify', '--strict', '--deep', path])
    if (v.code !== 0) throw new Error(`The ${what} Boathouse Computer Use is not validly signed (${(v.stderr || v.stdout).trim().slice(0, 200)}). Reinstall Boathouse.`)
    const t = await requirement()
    if (t) {
      const r = await d.exec('/usr/bin/codesign', ['--verify', '--strict', '--deep', `-R=${t}`, path])
      if (r.code !== 0) throw new Error(`The ${what} Boathouse Computer Use is not signed by the same signer as Boathouse. Reinstall Boathouse.`)
    }
  }

  async function ident(path: string): Promise<Ident | undefined> {
    const exe = exePath(path)
    if (!existsSync(exe)) return undefined
    let version: string | undefined
    try { version = /<key>CFBundleVersion<\/key>\s*<string>([^<]*)<\/string>/.exec(readFileSync(join(path, 'Contents/Info.plist'), 'utf8'))?.[1] } catch { /* binary plist: the hash decides */ }
    const r = await d.exec('/usr/bin/codesign', ['-dvvv', exe])
    const cd = /CDHash=([0-9a-f]+)/.exec(r.stdout + r.stderr)?.[1]
    return { version, hash: cd ? `cd:${cd}` : `sha:${createHash('sha256').update(readFileSync(exe)).digest('hex')}` }
  }

  async function ping(timeoutMs = 2000): Promise<Ping | undefined> {
    try {
      const r = await call(sock(), { op: 'ping' }, undefined, timeoutMs)
      if (r.ok !== true || typeof r.pid !== 'number') return undefined
      return (last = { ok: true, pid: r.pid, version: typeof r.version === 'string' ? r.version : undefined, accessibility: r.accessibility === true, screen: r.screen === true, locked: r.locked === true })
    } catch { return undefined }
  }

  /** Is this pid really our installed helper? `ps comm` is spoofable (exec -a); codesign asks the kernel about the live process. */
  async function verifyPid(pid: number): Promise<void> {
    if (verifiedPid === pid) return
    let want = await requirement()
    if (!want) {
      const i = await ident(app())
      if (!i?.hash.startsWith('cd:')) throw new Error('Refusing Computer Use helper: cannot verify the running process.')
      want = `cdhash H"${i.hash.slice(3)}"`
    }
    const r = await d.exec('/usr/bin/codesign', ['--verify', `-R=${want}`, String(pid)])
    if (r.code !== 0) throw new Error('Refusing Computer Use helper: the process answering is not the installed Boathouse Computer Use.')
    verifiedPid = pid
  }

  async function quitRunning(): Promise<void> {
    const p = await ping()
    if (!p) return
    await verifyPid(p.pid) // before quit or kill: never signal a pid we have not verified
    await call(sock(), { op: 'quit' }, undefined, 2000).catch(() => {})
    const end = d.now() + QUIT_WAIT_MS
    while (d.alive(p.pid) && d.now() < end) await d.sleep(100)
    if (d.alive(p.pid)) d.kill(p.pid) // by pid, never by name
    verifiedPid = 0
  }

  async function install(): Promise<void> {
    const src = d.sourceApp()
    if (!src) throw new Error('Boathouse Computer Use is missing from this build.')
    const home = d.home()
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const st = lstatSync(home)
    if (!st.isDirectory() || (d.uid !== undefined && st.uid !== d.uid)) throw new Error('The Computer Use folder is not ours.')
    for (const n of readdirSync(home)) if (/\.(new|old)-/.test(n)) rmSync(join(home, n), { recursive: true, force: true }) // leftovers of an interrupted update
    const dst = app()
    const [a, b] = [await ident(src), await ident(dst)]
    if (!a) throw new Error('Boathouse Computer Use is missing from this build.')
    if (b && a.version === b.version && a.hash === b.hash && !heal) {
      // Same main executable does not mean an intact bundle (a nested resource may have changed): heal once by reinstalling from the verified source.
      const ok = await verify(dst, 'installed').then(() => true, () => false)
      if (ok) return
    }
    await verify(src, 'bundled')
    await quitRunning()
    const tag = randomBytes(4).toString('hex')
    const staging = `${dst}.new-${tag}`
    const old = `${dst}.old-${tag}`
    try {
      const r = await d.exec('/usr/bin/ditto', ['--noqtn', src, staging]) // a quarantined copy would hit a hidden Gatekeeper prompt under `open -g -j`
      if (r.code !== 0) throw new Error(`Could not copy Boathouse Computer Use: ${r.stderr.trim().slice(0, 200)}`)
      await verify(staging, 'copied')
      const had = existsSync(dst)
      if (had) renameSync(dst, old)
      try { renameSync(staging, dst) } catch (e) { if (had) renameSync(old, dst); throw e }
      if (had) rmSync(old, { recursive: true, force: true })
      heal = false
    } finally { rmSync(staging, { recursive: true, force: true }) } // never a half-copied bundle outside the final path
  }

  /** The reported pid must be OUR installed helper (checked by code signature), and the socket dir private to us. */
  async function identity(p: Ping): Promise<void> {
    const dir = dirname(sock())
    const st = lstatSync(dir, { throwIfNoEntry: false })
    if (!st || !st.isDirectory() || (st.mode & 0o777) !== 0o700 || (d.uid !== undefined && st.uid !== d.uid)) throw new Error('Refusing Computer Use helper: its socket folder is not a private folder of this user.')
    await verifyPid(p.pid)
  }

  async function launch(): Promise<void> {
    if (d.now() < retryAt) throw new Error(`${lastError} (retrying in ${Math.ceil((retryAt - d.now()) / 1000)}s)`)
    try {
      await install()
      installChecked = true
      await verify(app(), 'installed')
      mkdirSync(dirname(sock()), { recursive: true, mode: 0o700 })
      const r = await d.exec('/usr/bin/open', ['-g', '-j', '-a', app(), '--args', '--socket', sock()]) // LaunchServices: its own TCC-responsible process
      if (r.code !== 0) throw new Error(`Could not launch Boathouse Computer Use: ${r.stderr.trim().slice(0, 200)}`)
      const end = d.now() + LAUNCH_WAIT_MS
      for (;;) {
        const p = await ping()
        if (p) { failures = 0; return }
        if (d.now() >= end) throw new Error('Boathouse Computer Use did not start.')
        await d.sleep(150)
      }
    } catch (e) {
      lastError = (e as Error).message
      retryAt = d.now() + Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** failures++)
      throw e
    }
  }

  async function ensure(): Promise<Ping> {
    let p = installChecked && !heal ? await ping() : undefined // first call of a daemon run re-checks the install: an app update must replace a running old helper
    if (!p) {
      launching ??= launch().finally(() => { launching = undefined })
      await launching
      p = await ping()
      if (!p) throw new Error('Boathouse Computer Use did not start.')
    }
    await identity(p) // never send a run to something we did not install
    return p
  }

  async function prompt(perm: 'accessibility' | 'screen'): Promise<void> {
    if (prompted.has(perm)) return
    prompted.add(perm)
    await call(sock(), { op: 'prompt', perm }, undefined, 10_000).catch(() => {})
  }

  return {
    available: () => d.sourceApp() !== undefined,
    info: () => last && { mode: 'helper', version: last.version, accessibility: last.accessibility, screen: last.screen },
    async request(argv, signal) {
      if (signal.aborted) return { ok: false, message: 'Cancelled' }
      try { await ensure() } catch (e) { return { ok: false, message: (e as Error).message } }
      let r: Record<string, unknown>
      try { r = await call(sock(), { op: 'run', argv }, signal) } catch (e) {
        if (signal.aborted) return { ok: false, message: 'Cancelled' }
        const m = (e as Error).message
        return { ok: false, message: /stopped|ECONNRESET|EPIPE|ENOENT|ECONNREFUSED/.test(m) ? 'Computer Use helper stopped' : m } // the next request respawns it
      }
      if (r.ok === true) {
        const stdout = typeof r.stdout === 'string' ? r.stdout : ''
        if (argv[0] === 'screenshot' && stdout.includes('PERM_DENIED')) await prompt('screen')
        return { ok: true, exitCode: typeof r.exitCode === 'number' ? r.exitCode : null, stdout }
      }
      const why = String(r.why ?? 'unknown')
      if (why === 'accessibility') await prompt('accessibility')
      if (why === 'tampered') heal = true
      await ping() // refresh the state the status output shows
      return { ok: false, message: WHY[why] ?? `Boathouse Computer Use failed (${why}).` }
    },
  }
}

let shared: Cua | undefined
/** One per daemon: the cached install check, backoff and prompts are per run. */
export const sharedCua = (): Cua => (shared ??= createCua())
