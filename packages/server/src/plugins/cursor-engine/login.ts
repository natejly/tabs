import os from 'node:os'
import type { CursorSdkLogin } from '@boathouse/protocol'
import { NOT_INSTALLED, once, parseLine, resolveSdk, startWorker, type Worker } from './cli.js'
import { resetStatus } from './status.js'

/**
 * Sign in without a Terminal: the worker calls the SDK's own browser login (no browser is opened by the worker). Boathouse shows the cursor.com link, the owner finishes in
 * their browser, and the SDK stores its own login. Boathouse only ever holds the link.
 */
const LIMIT_MS = 15 * 60_000
let state: CursorSdkLogin = { phase: 'idle' }
let worker: Worker | undefined
let timer: ReturnType<typeof setTimeout> | undefined

const end = (next: CursorSdkLogin): void => {
  clearTimeout(timer)
  worker?.kill()
  worker = undefined
  state = next
  resetStatus()
}
export const loginState = (): CursorSdkLogin => state

/** Only Cursor's own sign-in page is ever shown as a link. */
export const safeUrl = (u: unknown): string | undefined => { try { const x = new URL(String(u)); return x.protocol === 'https:' && /(^|\.)cursor\.com$/.test(x.hostname) ? x.toString() : undefined } catch { return undefined } }

export function startLogin(): CursorSdkLogin {
  if (state.phase === 'waiting') return state
  if (!resolveSdk()) return (state = { phase: 'failed', error: NOT_INSTALLED })
  state = { phase: 'waiting' }
  const w = startWorker('login', os.tmpdir(), process.env, { onOverflow: () => { if (worker === w) end({ phase: 'failed', error: 'Cursor sent an oversized answer and was stopped.' }) } })
  worker = w
  void w.exited.then(() => { if (worker === w) end({ phase: 'failed', error: 'Cursor stopped before the sign-in finished.' }) })
  w.onLine((l) => {
    const m = parseLine(l)
    if (!m || worker !== w) return
    if (m.ev === 'url') {
      const url = safeUrl(m.url)
      if (url && state.phase === 'waiting') { state = { phase: 'waiting', url }; clearTimeout(timer); timer = setTimeout(() => end({ phase: 'failed', error: 'The sign-in timed out. Try again.' }), LIMIT_MS); timer.unref() }
      else if (!url) end({ phase: 'failed', error: 'Cursor did not return a sign-in link.' })
    } else if (m.ev === 'done') end({ phase: 'done' })
    else if (m.ev === 'error') end({ phase: 'failed', error: String(m.message || 'The sign-in did not finish.').slice(0, 200) })
  })
  return state
}

export function cancelLogin(): CursorSdkLogin {
  if (state.phase === 'waiting') end({ phase: 'idle' })
  return state
}

/** Forget the SDK's stored sign-in (local only: Cursor's key stays valid until it expires or is revoked from the dashboard). */
export async function logout(): Promise<CursorSdkLogin> {
  try { await once('logout') } finally { state = { phase: 'idle' }; resetStatus() }
  return state
}
