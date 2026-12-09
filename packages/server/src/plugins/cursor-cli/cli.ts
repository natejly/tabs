import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { offline } from '../../offline.js'
import { childEnv } from '../claude-code/term.js'
import { killGroup } from '../codex-cli/cli.js'
import type { HelpFlags } from './args.js'

export { killGroup }

/**
 * Test seams, unset in production. BOATHOUSE_CURSOR_BIN pins the binary. BOATHOUSE_CURSOR_HOME gives the CLI its own HOME, so a test never reads or writes the owner's ~/.cursor
 * (sign-in, config, chats).
 */
export const INSTALL_HINT = 'curl https://cursor.com/install -fsS | bash'
export const NOT_INSTALLED = `Cursor is not installed. Install it with \`${INSTALL_HINT}\` in Terminal, then run \`cursor-agent login\`.`
/** The same, for a paired computer: the CLI and its sign-in are that computer's own. */
export const notInstalledOn = (machine: string): string => `Cursor is not installed on ${machine}. Install it there with \`${INSTALL_HINT}\` in Terminal, then run \`cursor-agent login\` there.`
export const SIGN_IN_HINT = 'Run `cursor-agent login` in Terminal.'
export const SIGNED_OUT = `Cursor isn't signed in. ${SIGN_IN_HINT}`
export const TEST_BIN = 'BOATHOUSE_CURSOR_BIN'
export const TEST_HOME = 'BOATHOUSE_CURSOR_HOME'

const ok = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
/** A sealed server (BOATHOUSE_FAKE_PROVIDER) never finds the owner's CLI; only a test that names its own binary and home gets one. */
const sealed = (): boolean => offline() && !process.env[TEST_HOME]

const realOf = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const sync = (bin: string, args: string[]): string => { try { return execFileSync(bin, args, { encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return String((e as { stdout?: unknown }).stdout ?? '') } }

// `agent` is a generic name: it only counts when it is Cursor's (the install symlinks it into a `cursor-agent` folder, or its own text says Cursor).
const agentMemo = new Map<string, boolean>()
export function isCursorAgent(p: string): boolean {
  const real = realOf(p)
  if (/(^|\/)cursor-agent(\/|$)/.test(real)) return true
  const key = `${real}:${(() => { try { return fs.statSync(real).mtimeMs } catch { return 0 } })()}`
  let v = agentMemo.get(key)
  if (v === undefined) { v = /cursor/i.test(sync(p, ['--version']) + sync(p, ['--help'])); agentMemo.set(key, v) }
  return v
}

const onPath = (name: string): string | undefined => (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, name)).find(ok)

/** The Cursor binary: the test seam, the settings override, `cursor-agent` in the usual spots, then a Cursor-owned `agent`; the login shell is asked last (a packaged app has a minimal PATH). Undefined = not installed. */
export function resolveCursor(override?: string): string | undefined {
  const t = process.env[TEST_BIN]
  if (t) return ok(t) ? t : undefined
  if (sealed()) return undefined
  const o = override?.trim()
  if (o) return path.isAbsolute(o) && ok(o) ? o : undefined
  const home = os.homedir()
  const dirs = [path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']
  const named = dirs.map((d) => path.join(d, 'cursor-agent')).find(ok) ?? onPath('cursor-agent')
  if (named) return named
  const generic = [...dirs.map((d) => path.join(d, 'agent')).filter(ok), onPath('agent')].find((p): p is string => !!p && isCursorAgent(p))
  if (generic) return generic
  return viaShell('cursor-agent') ?? ((p) => (p && isCursorAgent(p) ? p : undefined))(viaShell('agent'))
}

// The login-shell lookup blocks the event loop (~150 ms), and the start box asks on every refresh: remember the answer. A miss is retried after a few minutes (or at once via forgetCursorLookup).
const SHELL_MEMO_MS = 5 * 60_000
const shellMemo = new Map<string, { at: number; p?: string }>()
export const forgetCursorLookup = (): void => shellMemo.clear()
function viaShell(name: string): string | undefined {
  const m = shellMemo.get(name)
  if (m && Date.now() - m.at < SHELL_MEMO_MS && (!m.p || ok(m.p))) return m.p
  let p: string | undefined
  try {
    const out = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', `command -v ${name}`], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' }).trim().split('\n').pop()
    p = out && path.isAbsolute(out) && ok(out) ? out : undefined
  } catch { p = undefined }
  shellMemo.set(name, { at: Date.now(), p })
  return p
}

/** Cheap, sync: which binary would run and when it last changed. A different value means Cursor was installed, removed or updated. */
export function cursorFingerprint(): string {
  const p = resolveCursor()
  if (!p) return 'none'
  try { return `${p}:${fs.statSync(realOf(p)).mtimeMs}` } catch { return p }
}

/**
 * The session's scrubbed env (childEnv), minus every CURSOR_* variable: the CLI runs on the owner's own `cursor-agent login`, never on an API key from Boathouse's environment.
 * Under the test seam HOME is a temp dir.
 */
export function cursorEnv(base: Record<string, string | undefined>): Record<string, string> {
  const e: Record<string, string | undefined> = childEnv(base)
  for (const k of Object.keys(e)) if (/^CURSOR_/i.test(k)) delete e[k]
  const h = process.env[TEST_HOME]
  if (h) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache') })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

export interface Ran { out: string; err: string; code: number | null; failed: boolean }
/** A short read-only call (`--version`, `status`, `models`, `--help`). SIGKILL on the deadline, since a hung CLI ignores SIGTERM. Never rejects. */
export function runCursor(bin: string, args: string[], env: Record<string, string | undefined> = process.env, timeout = 8000): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, killSignal: 'SIGKILL', env: cursorEnv(env) as NodeJS.ProcessEnv, maxBuffer: 1024 * 1024, cwd: os.tmpdir() }, (err, out, errOut) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0
      resolve({ out: String(out ?? ''), err: String(errOut ?? ''), code, failed: !!err })
    })
  })
}

/** `cursor-agent --version`: a bare version ("2025.09.12-abc" or "1.2.3"); the first token that looks like one. */
export async function cursorVersion(bin: string, env: Record<string, string | undefined> = process.env): Promise<string | undefined> {
  const r = await runCursor(bin, ['--version'], env, 5000)
  if (r.failed) return undefined
  return /\d[\w.-]*/.exec(r.out.trim())?.[0]
}

// The flag set differs between versions: `--help` is read once per binary (path + mtime) and only the flags it lists are passed.
const helpMemo = new Map<string, HelpFlags>()
// A flag counts only where an option is listed (a line starting with it, or `-x, --flag`): another flag's description may mention it ("--yolo: alias for --force").
const listed = (text: string, flag: string): boolean => new RegExp(`^\\s*(?:-\\w,?\\s+)?${flag}\\b`, 'm').test(text)
export const parseHelp = (text: string): HelpFlags => ({ trust: listed(text, '--trust'), workspace: listed(text, '--workspace'), force: listed(text, '--force'), yolo: listed(text, '--yolo'), mode: listed(text, '--mode'), approveMcps: listed(text, '--approve-mcps') })
export async function helpFlags(bin: string, env: Record<string, string | undefined> = process.env): Promise<HelpFlags | undefined> {
  const key = cursorFingerprint()
  const hit = helpMemo.get(key)
  if (hit) return hit
  const r = await runCursor(bin, ['--help'], env, 8000)
  const text = r.out + r.err
  if (!text.trim()) return undefined // unknown: the caller passes the documented flags as they are
  const flags = parseHelp(text)
  helpMemo.set(key, flags)
  return flags
}
export const forgetHelp = (): void => helpMemo.clear()
