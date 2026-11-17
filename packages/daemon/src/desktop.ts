import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { RequestFrame } from '@boathouse/protocol'

export type DesktopFrame = Extract<RequestFrame, { type: 'desktop' }>
const OPS = new Set(['status', 'snapshot', 'screenshot'])
const APP = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/
const SESSION = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/ // no leading dash: never read as a flag
const BIN = /^agent-desktop-darwin-(arm64|x64)$/
const HELPER = /^agent-desktop-macos-helper-darwin-(arm64|x64)$/
const TIMEOUT_MS = 30_000
const MAX_BUFFER = 64 * 1024 * 1024 // a retina window screenshot as base64

/** Why a frame is refused, or the argv the daemon will run. The server's argv is never trusted: only fields, rebuilt here from a closed set. */
export function plan(f: DesktopFrame): { error: string } | { argv: string[]; bin: string; helper: string } {
  if (!OPS.has(f.op)) return { error: 'Unknown desktop op' }
  if (f.app !== undefined && (typeof f.app !== 'string' || !APP.test(f.app))) return { error: 'Invalid app' }
  if (f.session !== undefined && (typeof f.session !== 'string' || !SESSION.test(f.session))) return { error: 'Invalid session' }
  if (f.op === 'screenshot' && f.app === undefined) return { error: 'screenshot needs an app' }
  let bin: string, helper: string
  try { bin = realpathSync(f.bin); helper = realpathSync(f.helper) } catch { return { error: 'agent-desktop is not installed' } }
  // Pins the path shape of the agent-desktop package (.../agent-desktop/bin, exact basenames), not the exact file. Frames only come from the authenticated server, which is trusted for approvals anyway; this keeps a malformed frame from running some other program.
  if (dirname(bin) !== dirname(helper) || !dirname(bin).endsWith('/agent-desktop/bin') || !BIN.test(basename(bin)) || !HELPER.test(basename(helper))) return { error: 'Not the agent-desktop binaries' }
  const app = f.app === undefined ? [] : ['--app', f.app]
  const session = f.session === undefined ? [] : ['--session', f.session]
  const argv = f.op === 'status' ? ['status'] : f.op === 'snapshot' ? ['snapshot', '--compact', ...app, ...session] : ['screenshot', ...app, ...session]
  return { argv, bin, helper }
}

/** Same state dir the server's act commands use (stateRoot() in packages/server/src/plugins/computer/desktop.ts: keep the two in step), so refs from a read resolve in a later click. Not os.tmpdir(): a daemon started without TMPDIR would differ. Private to this user. */
let userTemp: string | undefined
const userTempDir = (): string => (userTemp ??= (() => {
  if (process.platform === 'darwin') try { const t = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8', timeout: 3000 }).trim(); if (t) return t } catch { /* fall back */ }
  return tmpdir()
})())
export function stateDir(): string {
  const dir = join(userTempDir(), 'boathouse-agent-desktop')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = lstatSync(dir)
  if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid())) throw new Error('agent-desktop state dir is not ours')
  chmodSync(dir, 0o700)
  return dir
}

export function runDesktop(p: { argv: string[]; bin: string; helper: string }, signal: AbortSignal): Promise<{ ok: true; exitCode: number | null; stdout: string } | { ok: false; message: string }> {
  let home: string
  try { home = stateDir() } catch (e) { return Promise.resolve({ ok: false, message: (e as Error).message }) }
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: homedir(), TMPDIR: process.env.TMPDIR ?? tmpdir(), AGENT_DESKTOP_MACOS_HELPER_PATH: p.helper, AGENT_DESKTOP_HOME: home }
  return new Promise((resolve) => {
    execFile(p.bin, p.argv, { env, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, signal, encoding: 'utf8' }, (err, stdout) => {
      if (!err) return resolve({ ok: true, exitCode: 0, stdout })
      const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: unknown }
      if (signal.aborted) return resolve({ ok: false, message: 'Cancelled' })
      if (e.killed) return resolve({ ok: false, message: `agent-desktop timed out after ${TIMEOUT_MS / 1000}s` })
      if (typeof e.code === 'number') return resolve({ ok: true, exitCode: e.code, stdout }) // the CLI reports its errors as JSON on stdout
      resolve({ ok: false, message: 'agent-desktop could not run' })
    })
  })
}
