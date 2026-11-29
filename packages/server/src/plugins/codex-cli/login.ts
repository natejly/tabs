import os from 'node:os'
import type { CodexLogin } from '@boathouse/protocol'
import { resolveCodex, startServer, NOT_INSTALLED, type Server } from './cli.js'
import { handshake, Rpc } from './rpc.js'
import { resetStatus } from './status.js'

/**
 * Sign in to Codex without a Terminal: `account/login/start` with the device-code flow (no local callback port, so nothing to collide with). Codex shows a URL and a one-time code,
 * the owner enters the code on OpenAI's page, and Codex writes its own login in its own home. Boathouse holds only the URL and code and never reads the token.
 */
const LIMIT_MS = 15 * 60_000
let state: CodexLogin = { phase: 'idle' }
let server: Server | undefined
let timer: ReturnType<typeof setTimeout> | undefined

const end = (next: CodexLogin): void => {
  clearTimeout(timer)
  server?.kill()
  server = undefined
  state = next
  resetStatus()
}
export const loginState = (): CodexLogin => state

/** Only OpenAI's own sign-in pages are ever shown as a link. */
const safeUrl = (u: unknown): string | undefined => { try { const x = new URL(String(u)); return x.protocol === 'https:' && /(^|\.)openai\.com$/.test(x.hostname) ? x.toString() : undefined } catch { return undefined } }

export async function startLogin(): Promise<CodexLogin> {
  if (state.phase === 'waiting') return state
  const bin = resolveCodex()
  if (!bin) return (state = { phase: 'failed', error: NOT_INSTALLED })
  state = { phase: 'waiting' }
  let s: Server
  try { s = startServer(bin, os.tmpdir(), process.env) } catch (e) { return (state = { phase: 'failed', error: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not start the sign-in.' }) }
  server = s
  const rpc = new Rpc(s)
  void s.exited.then(() => { rpc.failAll(new Error('Codex exited')); if (server === s) end({ phase: 'failed', error: 'Codex stopped before the sign-in finished.' }) })
  rpc.onNotification = (n) => {
    if (n.method !== 'account/login/completed' || server !== s) return
    end(n.params.success ? { phase: 'done' } : { phase: 'failed', error: String(n.params.error || 'The sign-in did not finish.') })
  }
  try {
    await handshake(rpc, '1')
    const r = await rpc.request<{ type: string; verificationUrl?: string; userCode?: string }>('account/login/start', { type: 'chatgptDeviceCode' }, 20_000)
    const url = safeUrl(r.verificationUrl)
    if (!url || !r.userCode) throw new Error('Codex did not return a sign-in link.')
    if (server === s && state.phase === 'waiting') { state = { phase: 'waiting', url, code: r.userCode }; timer = setTimeout(() => end({ phase: 'failed', error: 'The sign-in timed out. Try again.' }), LIMIT_MS); timer.unref() }
  } catch (e) { if (server === s) end({ phase: 'failed', error: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not start the sign-in.' }) }
  return state
}

export function cancelLogin(): CodexLogin {
  if (state.phase === 'waiting') end({ phase: 'idle' })
  return state
}
