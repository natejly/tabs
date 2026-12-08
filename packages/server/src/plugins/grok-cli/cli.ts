import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { offline } from '../../offline.js'
import { childEnv } from '../claude-code/term.js'
import { killGroup } from '../codex-cli/cli.js'

export { killGroup }

/**
 * Test seams, unset in production. BOATHOUSE_GROK_BIN pins the binary. BOATHOUSE_GROK_HOME gives the CLI its own HOME and GROK_HOME, so a test never reads or writes the owner's ~/.grok
 * (sign-in, config, sessions).
 */
export const INSTALL_HINT = 'curl -fsSL https://x.ai/cli/install.sh | bash'
export const NOT_INSTALLED = `The grok CLI is not installed. Install it with \`${INSTALL_HINT}\` in Terminal, then run \`grok login\`.`
/** The same, for a paired computer: the CLI and its sign-in are that computer's own. */
export const notInstalledOn = (machine: string): string => `The grok CLI is not installed on ${machine}. Install it there with \`${INSTALL_HINT}\` in Terminal, then run \`grok login\` there.`
export const SIGN_IN_HINT = 'Run `grok login` in Terminal.'
export const SIGNED_OUT = `Grok isn't signed in. ${SIGN_IN_HINT}`
export const TEST_BIN = 'BOATHOUSE_GROK_BIN'
export const TEST_HOME = 'BOATHOUSE_GROK_HOME'

const ok = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
/** A sealed server (BOATHOUSE_FAKE_PROVIDER) never finds the owner's CLI; only a test that names its own binary and home gets one. */
const sealed = (): boolean => offline() && !process.env[TEST_HOME]

const onPath = (name: string): string | undefined => (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, name)).find(ok)

/** The grok binary: the test seam, the settings override, `grok` in the usual spots, then the login shell (a packaged app has a minimal PATH). Undefined = not installed. */
export function resolveGrok(override?: string): string | undefined {
  const t = process.env[TEST_BIN]
  if (t) return ok(t) ? t : undefined
  if (sealed()) return undefined
  const o = override?.trim()
  if (o) return path.isAbsolute(o) && ok(o) ? o : undefined
  const home = os.homedir()
  const named = [path.join(home, '.local/bin'), path.join(home, '.grok/bin'), '/opt/homebrew/bin', '/usr/local/bin'].map((d) => path.join(d, 'grok')).find(ok) ?? onPath('grok')
  return named ?? viaShell()
}

// The login-shell lookup blocks the event loop (~150 ms), and the start box asks on every refresh: remember the answer. A miss is retried after a few minutes (or at once via forgetGrokLookup).
const SHELL_MEMO_MS = 5 * 60_000
let shellMemo: { at: number; p?: string } | undefined
export const forgetGrokLookup = (): void => { shellMemo = undefined }
function viaShell(): string | undefined {
  if (shellMemo && Date.now() - shellMemo.at < SHELL_MEMO_MS && (!shellMemo.p || ok(shellMemo.p))) return shellMemo.p
  let p: string | undefined
  try {
    const out = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'command -v grok'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' }).trim().split('\n').pop()
    p = out && path.isAbsolute(out) && ok(out) ? out : undefined
  } catch { p = undefined }
  shellMemo = { at: Date.now(), p }
  return p
}

/** Cheap, sync: which binary would run and when it last changed. A different value means grok was installed, removed or updated. */
export function grokFingerprint(): string {
  const p = resolveGrok()
  if (!p) return 'none'
  try { return `${p}:${fs.statSync(fs.realpathSync(p)).mtimeMs}` } catch { return p }
}

/**
 * The session's scrubbed env (childEnv), minus every XAI_*, CURSOR_* and GROK_* variable but GROK_HOME: the CLI runs on the owner's own `grok login`, never on an API key from Boathouse's environment.
 * GROK_DISABLE_AUTOUPDATER stops a self-update from replacing the binary under a running session. Under the test seam HOME and GROK_HOME are a temp dir.
 */
export function grokEnv(base: Record<string, string | undefined>): Record<string, string> {
  const e: Record<string, string | undefined> = childEnv(base)
  for (const k of Object.keys(e)) if (/^(XAI|CURSOR|GROK)_/i.test(k) && k !== 'GROK_HOME') delete e[k]
  e.GROK_DISABLE_AUTOUPDATER = '1'
  const h = process.env[TEST_HOME]
  if (h) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), GROK_HOME: d('grok'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache') })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

export interface Ran { out: string; err: string; code: number | null; failed: boolean }
/** A short read-only call (`--version`, `whoami`, `models`). SIGKILL on the deadline, since a hung CLI ignores SIGTERM. Never rejects. */
export function runGrok(bin: string, args: string[], env: Record<string, string | undefined> = process.env, timeout = 8000): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, killSignal: 'SIGKILL', env: grokEnv(env) as NodeJS.ProcessEnv, maxBuffer: 1024 * 1024, cwd: os.tmpdir() }, (err, out, errOut) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0
      resolve({ out: String(out ?? ''), err: String(errOut ?? ''), code, failed: !!err })
    })
  })
}

/** `grok --version`: "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]" -> "2.0.15". */
export async function grokVersion(bin: string, env: Record<string, string | undefined> = process.env): Promise<string | undefined> {
  const r = await runGrok(bin, ['--version'], env, 5000)
  if (r.failed) return undefined
  return /\d+\.\d+[\w.-]*/.exec(r.out.trim())?.[0]
}
