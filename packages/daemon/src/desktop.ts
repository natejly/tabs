import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { DesktopHelperInfo, RequestFrame } from '@boathouse/protocol'
import type { Cua, CuaResult } from './cua.js'

export type DesktopFrame = Extract<RequestFrame, { type: 'desktop' }>
export const READ_OPS = new Set(['status', 'snapshot', 'screenshot'])
const OPS = new Set([...READ_OPS, 'click', 'type', 'press', 'launch', 'close-app'])
const APP = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/
const SESSION = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/ // no leading dash: never read as a flag
const REF = /^@[A-Za-z0-9]+:e\d+$/
const COMBO = /^[A-Za-z0-9][A-Za-z0-9+_-]{0,39}$/
const BIN = /^agent-desktop-darwin-(arm64|x64)$/
const HELPER = /^agent-desktop-macos-helper-darwin-(arm64|x64)$/
const TIMEOUT_MS = 30_000
const MAX_BUFFER = 64 * 1024 * 1024 // a retina window screenshot as base64

/** Why a frame is refused, or the argv the daemon will run (the closed grammar of the helper contract). The server's argv is never trusted: only fields, rebuilt here. */
export function plan(f: DesktopFrame): { error: string } | { argv: string[] } {
  if (!OPS.has(f.op)) return { error: 'Unknown desktop op' }
  if (f.app !== undefined && (typeof f.app !== 'string' || !APP.test(f.app))) return { error: 'Invalid app' }
  if (f.session !== undefined && (typeof f.session !== 'string' || !SESSION.test(f.session))) return { error: 'Invalid session' }
  const app = f.app === undefined ? [] : ['--app', f.app]
  const session = f.session === undefined ? [] : ['--session', f.session]
  const needApp = (): string | undefined => (f.app === undefined ? `${f.op} needs an app` : undefined)
  const ref = (): string | undefined => (typeof f.ref === 'string' && REF.test(f.ref) ? undefined : 'Invalid ref')
  let err: string | undefined
  switch (f.op) {
    case 'status': return { argv: ['status'] }
    case 'snapshot': return { argv: ['snapshot', '--compact', ...app, ...session] }
    case 'screenshot': return (err = needApp()) ? { error: err } : { argv: ['screenshot', ...app, ...session] }
    case 'click': return (err = ref()) ? { error: err } : { argv: ['click', f.ref!, ...session] }
    case 'type':
      if ((err = ref())) return { error: err }
      if (typeof f.text !== 'string' || f.text.length > 10000) return { error: 'Invalid text' }
      return { argv: ['type', f.ref!, ...session, '--', f.text] } // `--` so text like "--force" is never read as a flag
    case 'press':
      if (typeof f.keys !== 'string' || !COMBO.test(f.keys)) return { error: 'Invalid keys' }
      return { argv: ['press', f.keys, ...app, ...session] }
    default: // launch, close-app
      return (err = needApp()) ? { error: err } : { argv: [f.op, f.app!, ...session] }
  }
}

/** Dev direct mode only: the pinned package's binaries. Pins the path shape (.../agent-desktop/bin, exact basenames), not the exact file; frames only come from the authenticated server, this keeps a malformed frame from running some other program. */
export function binaries(f: DesktopFrame): { error: string } | { bin: string; helper: string } {
  let bin: string, helper: string
  try { bin = realpathSync(f.bin ?? ''); helper = realpathSync(f.helper ?? '') } catch { return { error: 'agent-desktop is not installed' } }
  if (dirname(bin) !== dirname(helper) || !dirname(bin).endsWith('/agent-desktop/bin') || !BIN.test(basename(bin)) || !HELPER.test(basename(helper))) return { error: 'Not the agent-desktop binaries' }
  return { bin, helper }
}

/** Helper when its bundle ships; dev without one (no swiftc) falls back to piece 1's direct exec, reported as such. A packaged daemon never falls back: that would put TCC back on Boathouse. */
export async function runFrame(f: DesktopFrame, argv: string[], cua: Cua, signal: AbortSignal): Promise<ResponseOf> {
  if (cua.available()) { const r = await cua.request(argv, signal); const helper = cua.info(); return helper ? { ...r, helper } : r }
  if (process.env.BOATHOUSE_RESOURCES) return { ok: false, message: 'Boathouse Computer Use is missing from this app. Reinstall Boathouse.' }
  const b = binaries(f)
  if ('error' in b) return { ok: false, message: 'Boathouse Computer Use is not built and agent-desktop is not installed (dev: pnpm --filter @boathouse/desktop build).' }
  return { ...(await runDesktop({ argv, ...b }, signal)), helper: { mode: 'direct' } }
}
type ResponseOf = (CuaResult | { ok: true; exitCode: number | null; stdout: string } | { ok: false; message: string }) & { helper?: DesktopHelperInfo }

/** State dir for direct mode (the helper keeps its own under the same name), so refs from a read resolve in a later click. Not os.tmpdir(): a daemon started without TMPDIR would differ. Private to this user. */
let userTemp: string | undefined
export const userTempDir = (): string => (userTemp ??= (() => {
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
