import { spawn, type ChildProcess } from 'node:child_process'
import type { ClaudePlanSignin } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { forgetModels } from '../../providers/keys.js'
import { cliEnv } from './client.js'
import { claudeStatus, defaultBin, invalidateStatus } from './status.js'

/** Tests replace this. Production opens the system browser, and only for Claude's own sign-in hosts. */
export const browser = { open: undefined as ((url: string) => Promise<void>) | undefined }
const HOSTS = /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/
const allowed = (url: string): boolean => { try { const u = new URL(url); return u.protocol === 'https:' && HOSTS.test(u.hostname) } catch { return false } }
export async function openSystem(url: string): Promise<void> {
  if (!allowed(url)) throw new Error('Unexpected sign-in destination.')
  const u = new URL(url)
  if (browser.open) return browser.open(u.toString())
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open'
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', u.toString()] : [u.toString()]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore', shell: false })
    child.once('error', () => reject(new Error('The browser could not be opened.')))
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('The browser could not be opened.'))))
  })
}

const TIMEOUT_MS = 10 * 60_000
let proc: ChildProcess | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let cur: ClaudePlanSignin = { phase: 'idle' }
export const signinState = (): ClaudePlanSignin => ({ ...cur })
const end = (next: ClaudePlanSignin): void => { clearTimeout(timer); proc = undefined; cur = next }
const terminate = (child: ChildProcess): void => {
  try { child.kill('SIGTERM') } catch { /* gone */ }
  const force = setTimeout(() => { if (child.exitCode === null) try { child.kill('SIGKILL') } catch { /* gone */ } }, 5000)
  force.unref()
  child.once('close', () => clearTimeout(force))
}

/** Runs the owner's own `claude auth login`: opens the sign-in URL it prints and passes a pasted code to its stdin. Nothing it prints is kept except that URL's host check. */
export function startSignin(ctx: Ctx, bin: string = defaultBin(), timeoutMs = TIMEOUT_MS): ClaudePlanSignin {
  if (proc) return signinState()
  if (offline()) { cur = { phase: 'failed', error: 'Sign-in needs a network connection.' }; return signinState() }
  let env: NodeJS.ProcessEnv
  try { env = cliEnv() as NodeJS.ProcessEnv } catch (e) { cur = { phase: 'failed', error: (e as Error).message }; return signinState() }
  cur = { phase: 'waiting' }
  let child: ChildProcess
  try { child = spawn(bin, ['auth', 'login', '--claudeai'], { env, stdio: ['pipe', 'pipe', 'pipe'] }) } catch { cur = { phase: 'failed', error: 'Could not start the Claude CLI.' }; return signinState() }
  proc = child
  let buf = ''
  const onData = (d: Buffer): void => {
    if (proc !== child) return
    buf = (buf + d.toString()).slice(-4000)
    // The CLI opens the browser itself; the URL it prints is the manual fallback, kept only if it is a Claude host.
    const url = !cur.url && /https:\/\/[^\s"'<>]+/.exec(buf)?.[0]
    if (url && allowed(url)) cur = { ...cur, url }
    if (/paste|enter.*code|code.*here/i.test(buf) && cur.phase === 'waiting' && !cur.needsCode) cur = { ...cur, needsCode: true }
  }
  child.stdout!.on('data', onData)
  child.stderr!.on('data', onData)
  child.stdin!.on('error', () => {})
  child.once('error', () => { if (proc === child) end({ phase: 'failed', error: 'Could not start the Claude CLI.' }) })
  child.once('close', (code) => {
    if (proc !== child) return
    clearTimeout(timer)
    invalidateStatus()
    void claudeStatus(ctx, bin).then((s) => { forgetModels(ctx, 'claude-cli'); end(s.state === 'signed_in' ? { phase: 'done' } : { phase: 'failed', error: code === 0 ? 'Sign-in did not finish.' : 'Sign-in failed or was cancelled.' }) }, () => end({ phase: 'failed', error: 'Sign-in failed.' }))
  })
  timer = setTimeout(() => {
    if (proc !== child) return
    end({ phase: 'failed', error: 'Sign-in timed out. Start again.' })
    terminate(child)
  }, timeoutMs)
  timer.unref()
  return signinState()
}

export function submitCode(code: string): boolean {
  if (!proc?.stdin?.writable || !cur.needsCode) return false
  proc.stdin.write(`${code.trim()}\n`)
  cur = { phase: 'waiting', ...(cur.url ? { url: cur.url } : {}) }
  return true
}

export function cancelSignin(): void {
  const p = proc
  if (p) { end({ phase: 'idle' }); terminate(p) }
}

/** The manual fallback: open the sign-in page the CLI printed, if the CLI's own browser launch did not. */
export const openSigninPage = async (): Promise<void> => { if (!proc || !cur.url) throw new Error('No sign-in in progress.'); await openSystem(cur.url) }
