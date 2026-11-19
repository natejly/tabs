import { execFile, spawn, type ChildProcess } from 'node:child_process'
import os from 'node:os'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { type EngineProfile, type ProfileLogin, type ProfileStatus, type ProfileEngine, DEFAULT_PROFILE_ID } from '@boathouse/protocol'
import { cliEnv } from '../claude-plan/client.js'
import path from 'node:path'
import { resolveClaudeCli } from './cli.js'
import { config } from './store.js'
import { codexVersion, NOT_INSTALLED as CODEX_MISSING, resolveCodex, startServer, type Server } from '../codex-cli/cli.js'
import { handshake, Rpc } from '../codex-cli/rpc.js'
import { NOT_INSTALLED as CURSOR_MISSING, once, parseLine, resolveSdk, startWorker, type Worker } from '../cursor-engine/cli.js'
import { cursorHome, ensureDir, type StoredProfile } from './profiles.js'

/**
 * Status and sign-in of an engine account. Both go through the CLI or SDK itself, pointed at the profile's folder: `claude auth status --json`, Codex's `account/read`, Cursor's
 * `Cursor.auth.status()`. No file in the folder is ever opened, and no token, address or key is read or shown: only a short plain plan or method label.
 * Sign-in is the vendor's own flow (Claude's browser login, Codex's device code, Cursor's browser link): the owner signs in themselves; Boathouse holds a link and a one-time code at most.
 */
export const deps = {
  /** The Claude CLI as an absolute path: the Settings override (the one sessions use), else the installed CLI. BOATHOUSE_CLAUDE_BIN is a test seam (a scripted claude); a sealed server never finds the owner's. */
  claudeBin: (ctx: Ctx): string | undefined => {
    if (process.env.BOATHOUSE_CLAUDE_BIN) return process.env.BOATHOUSE_CLAUDE_BIN
    if (offline()) return undefined
    const c = config(ctx).cliPath
    try { const b = resolveClaudeCli(c || undefined, c ? {} : { preferInstalled: true }); return b && path.isAbsolute(b) ? b : undefined } catch { return undefined }
  },
}
const HOSTS: Record<ProfileEngine, RegExp> = { 'claude-code': /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/, codex: /(^|\.)openai\.com$/, cursor: /(^|\.)cursor\.com$/ }
/** Only the vendor's own sign-in pages are ever shown as a link. */
export const safeUrl = (engine: ProfileEngine, u: unknown): string | undefined => { try { const x = new URL(String(u)); return x.protocol === 'https:' && HOSTS[engine].test(x.hostname) ? x.toString() : undefined } catch { return undefined } }
const word = (v: unknown): string | undefined => (typeof v === 'string' && /^[\w .-]{1,32}$/.test(v) ? v : undefined)
const keyOf = (p: EngineProfile): string => `${p.engine}:${p.id}`

/** The folder this profile signs in under; undefined for the Default (the CLI's normal location, untouched). */
const folder = (ctx: Ctx, p: EngineProfile): string | undefined => (p.default ? undefined : p.engine === 'cursor' ? cursorHome(ctx, p as StoredProfile) : ensureDir(ctx, p as StoredProfile)) // checked: a folder swapped for a link is refused
const claudeEnv = (dir?: string): Record<string, string> => Object.fromEntries(Object.entries({ ...cliEnv(), ...(dir ? { CLAUDE_CONFIG_DIR: dir } : {}) }).filter((kv): kv is [string, string] => kv[1] !== undefined))

// ---- status ----
const run = (bin: string, args: string[], env: Record<string, string>): Promise<{ code: number | string; out: string }> =>
  new Promise((resolve) => { execFile(bin, args, { timeout: 8000, env: env as NodeJS.ProcessEnv, maxBuffer: 256 * 1024, killSignal: 'SIGKILL' }, (err, out) => resolve({ code: err ? ((err as NodeJS.ErrnoException).code ?? 1) : 0, out: String(out ?? '') })) }) // exit 1 (signed out) still prints its JSON

async function claudeStatus(ctx: Ctx, dir: string | undefined): Promise<ProfileStatus> {
  const bin = deps.claudeBin(ctx)
  if (!bin) return { state: 'not_installed', hint: 'Claude Code is not installed.' }
  const env = claudeEnv(dir)
  const st = await run(bin, ['auth', 'status', '--json'], env)
  if (st.code === 'ENOENT' || st.code === 'EACCES') return { state: 'not_installed', hint: 'Claude Code is not installed.' }
  let loggedIn = false, method: string | undefined, plan: string | undefined
  try { const j = JSON.parse(st.out); loggedIn = j.loggedIn === true; method = word(j.authMethod); plan = word(j.subscriptionType) } catch { /* not JSON: signed out */ } // only these three fields are read; the rest holds an address
  return loggedIn ? { state: 'signed_in', ...(plan ? { plan } : {}), ...(method ? { method } : {}) } : { state: 'signed_out', hint: 'Not signed in.' }
}

async function codexStatus(dir: string | undefined): Promise<ProfileStatus> {
  const bin = resolveCodex()
  if (!bin) return { state: 'not_installed', hint: CODEX_MISSING }
  const server = startServer(bin, os.tmpdir(), process.env, { ...(dir ? { home: dir } : {}) })
  try {
    const rpc = new Rpc(server)
    void server.exited.then(() => rpc.failAll(new Error('Codex exited')))
    await handshake(rpc, '1')
    const a = (await rpc.request<{ account: { type: string; planType?: string } | null }>('account/read', {}, 15_000)).account
    const version = await codexVersion(bin).catch(() => undefined)
    return a ? { state: 'signed_in', ...(a.type === 'apiKey' ? { method: 'API key' } : a.type === 'chatgpt' ? { method: 'ChatGPT' } : {}), ...(word(a.planType) ? { plan: word(a.planType) } : {}), ...(version ? { version } : {}) } : { state: 'signed_out', hint: 'Not signed in.' }
  } catch (e) { return { state: 'error', hint: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not be checked' } } finally { server.kill() }
}

async function cursorStatus(home: string | undefined): Promise<ProfileStatus> {
  if (!resolveSdk()) return { state: 'not_installed', hint: CURSOR_MISSING }
  try {
    const m = await once('status', 25_000, home)
    if (m.ev !== 'status') return { state: 'error', hint: String(m.message || 'Cursor could not be checked').slice(0, 200) }
    if (m.installed === false) return { state: 'not_installed', hint: CURSOR_MISSING }
    if (typeof m.error === 'string') return { state: 'error', hint: m.error.slice(0, 200) }
    return m.signedIn === true ? { state: 'signed_in', ...(typeof m.version === 'string' && word(m.version) ? { version: m.version } : {}) } : { state: 'signed_out', hint: 'Not signed in.' } // the address the SDK reports is dropped
  } catch (e) { return { state: 'error', hint: e instanceof Error ? e.message.slice(0, 200) : 'Cursor could not be checked' } }
}

export function profileStatus(ctx: Ctx, p: EngineProfile): Promise<ProfileStatus> {
  let dir: string | undefined
  try { dir = folder(ctx, p) } catch (e) { return Promise.resolve({ state: 'error', hint: e instanceof Error ? e.message.slice(0, 200) : 'The account folder is not usable' }) }
  return p.engine === 'claude-code' ? claudeStatus(ctx, dir) : p.engine === 'codex' ? codexStatus(dir) : cursorStatus(dir)
}

// ---- sign-in ----
const LIMIT_MS = 10 * 60_000
interface Run { state: ProfileLogin; stop?: () => void; code?: (c: string) => boolean; timer?: ReturnType<typeof setTimeout> }
const runs = new Map<string, Run>()
export const loginState = (p: EngineProfile): ProfileLogin => ({ ...(runs.get(keyOf(p))?.state ?? { phase: 'idle' }) })
export function dropLogins(id?: string): void { for (const [k, r] of runs) if (!id || k.endsWith(`:${id}`)) { clearTimeout(r.timer); r.stop?.(); runs.delete(k) } }

/** Start the vendor's own sign-in for a stored profile. The Default is never signed in from here. */
export function startLogin(ctx: Ctx, p: EngineProfile): ProfileLogin {
  if (p.default || p.id === DEFAULT_PROFILE_ID) return { phase: 'failed', error: "The Default account is the CLI's own sign-in." }
  const k = keyOf(p)
  const old = runs.get(k)
  if (old?.state.phase === 'waiting') return { ...old.state }
  const r: Run = { state: { phase: 'waiting' } }
  runs.set(k, r)
  const end = (next: ProfileLogin): void => { if (runs.get(k) !== r || r.state.phase !== 'waiting') return; clearTimeout(r.timer); r.state = next; r.code = undefined; const s = r.stop; r.stop = undefined; s?.() }
  const fail = (m: string): ProfileLogin => (end({ phase: 'failed', error: m }), r.state)
  let dir: string
  try { dir = folder(ctx, p)! } catch (e) { return fail(e instanceof Error ? e.message.slice(0, 200) : 'The account folder is not usable') }
  r.timer = setTimeout(() => end({ phase: 'failed', error: 'The sign-in timed out. Try again.' }), LIMIT_MS)
  r.timer.unref()
  if (p.engine === 'claude-code') claudeLogin(ctx, r, end, fail, dir)
  else if (p.engine === 'codex') codexLogin(r, end, fail, dir)
  else cursorLogin(r, end, fail, dir)
  return { ...r.state }
}

function claudeLogin(ctx: Ctx, r: Run, end: (n: ProfileLogin) => void, fail: (m: string) => ProfileLogin, dir: string): void {
  const bin = deps.claudeBin(ctx)
  if (!bin) { fail('Claude Code is not installed.'); return }
  let child: ChildProcess
  try { child = spawn(bin, ['auth', 'login', '--claudeai'], { env: claudeEnv(dir), stdio: ['pipe', 'pipe', 'pipe'] }) } catch { fail('Could not start the Claude CLI.'); return }
  let buf = ''
  const onData = (d: Buffer): void => {
    buf = (buf + d.toString()).slice(-4000)
    // the CLI opens the browser itself; the first printed URL on a Claude host is the manual fallback (others, such as a docs link, are skipped)
    const safe = r.state.url ? undefined : [...buf.matchAll(/https:\/\/[^\s"'<>]+/g)].map((m) => safeUrl('claude-code', m[0])).find(Boolean)
    if (safe && r.state.phase === 'waiting') r.state = { ...r.state, url: safe }
    if (/paste|enter.*code|code.*here/i.test(buf) && r.state.phase === 'waiting' && !r.state.needsCode) r.state = { ...r.state, needsCode: true }
  }
  child.stdout!.on('data', onData); child.stderr!.on('data', onData)
  child.stdin!.on('error', () => {})
  r.code = (c) => { if (!child.stdin?.writable || !r.state.needsCode) return false; child.stdin.write(`${c.trim()}\n`); r.state = { phase: 'waiting', ...(r.state.url ? { url: r.state.url } : {}) }; return true }
  r.stop = () => { try { child.kill('SIGTERM') } catch { /* gone */ } const f = setTimeout(() => { if (child.exitCode === null) try { child.kill('SIGKILL') } catch { /* gone */ } }, 5000); f.unref() }
  child.once('error', () => fail('Could not start the Claude CLI.'))
  child.once('close', (code) => { // the exit alone proves nothing: ask the CLI whether this account is now signed in
    if (r.state.phase !== 'waiting') return
    void claudeStatus(ctx, dir).then((s) => end(s.state === 'signed_in' ? { phase: 'done' } : { phase: 'failed', error: code === 0 ? 'Sign-in did not finish.' : 'Sign-in failed or was cancelled.' }), () => end({ phase: 'failed', error: 'Sign-in failed.' }))
  })
}

function codexLogin(r: Run, end: (n: ProfileLogin) => void, fail: (m: string) => ProfileLogin, dir: string): void {
  const bin = resolveCodex()
  if (!bin) { fail(CODEX_MISSING); return }
  let server: Server
  try { server = startServer(bin, os.tmpdir(), process.env, { home: dir }) } catch { fail('Codex could not start the sign-in.'); return }
  const rpc = new Rpc(server)
  r.stop = () => server.kill()
  void server.exited.then(() => { rpc.failAll(new Error('Codex exited')); end({ phase: 'failed', error: 'Codex stopped before the sign-in finished.' }) })
  rpc.onNotification = (n) => { if (n.method === 'account/login/completed') end(n.params.success ? { phase: 'done' } : { phase: 'failed', error: String(n.params.error || 'The sign-in did not finish.').slice(0, 200) }) }
  void (async () => {
    try {
      await handshake(rpc, '1')
      const x = await rpc.request<{ verificationUrl?: string; userCode?: string }>('account/login/start', { type: 'chatgptDeviceCode' }, 20_000)
      const url = safeUrl('codex', x.verificationUrl)
      if (!url || !x.userCode) throw new Error('Codex did not return a sign-in link.')
      if (r.state.phase === 'waiting') r.state = { phase: 'waiting', url, code: String(x.userCode).slice(0, 32) }
    } catch (e) { end({ phase: 'failed', error: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not start the sign-in.' }) }
  })()
}

function cursorLogin(r: Run, end: (n: ProfileLogin) => void, fail: (m: string) => ProfileLogin, home: string): void {
  if (!resolveSdk()) { fail(CURSOR_MISSING); return }
  let w: Worker
  try { w = startWorker('login', os.tmpdir(), process.env, { home, onOverflow: () => end({ phase: 'failed', error: 'Cursor sent an oversized answer and was stopped.' }) }) } catch { fail('Cursor could not start the sign-in.'); return }
  r.stop = () => w.kill()
  void w.exited.then(() => end({ phase: 'failed', error: 'Cursor stopped before the sign-in finished.' }))
  w.onLine((l) => {
    const m = parseLine(l)
    if (!m) return
    if (m.ev === 'url') { const url = safeUrl('cursor', m.url); if (url) { if (r.state.phase === 'waiting') r.state = { phase: 'waiting', url } } else end({ phase: 'failed', error: 'Cursor did not return a sign-in link.' }) }
    else if (m.ev === 'done') end({ phase: 'done' })
    else if (m.ev === 'error') end({ phase: 'failed', error: String(m.message || 'The sign-in did not finish.').slice(0, 200) })
  })
}

export const submitCode = (p: EngineProfile, code: string): boolean => runs.get(keyOf(p))?.code?.(code) ?? false
export function cancelLogin(p: EngineProfile): ProfileLogin {
  const r = runs.get(keyOf(p))
  if (r?.state.phase === 'waiting') { clearTimeout(r.timer); const s = r.stop; r.stop = undefined; r.state = { phase: 'idle' }; s?.() }
  return loginState(p)
}

/** Sign a Claude account out in its own folder before the folder is deleted, so its Keychain item goes too. Only ever a stored profile's folder (never the default, which has no folder here); best effort. */
export function logoutClaude(ctx: Ctx, p: StoredProfile): Promise<void> {
  const bin = p.engine === 'claude-code' ? deps.claudeBin(ctx) : undefined
  if (!bin) return Promise.resolve()
  let dir: string
  try { dir = ensureDir(ctx, p) } catch { return Promise.resolve() }
  return run(bin, ['auth', 'logout'], claudeEnv(dir)).then(() => undefined)
}
