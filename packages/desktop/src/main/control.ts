import { setHalted } from './local-settings'
import { checkedToken, serverUrl } from './server'
import { emitState, state } from './state'

/** POST with retries (backoff 0, 0.5, 1.5 s); true only when the server answered 2xx. */
async function post(path: string, delays = [0, 500, 1500]): Promise<boolean> {
  for (const d of delays) {
    if (d) await new Promise((r) => setTimeout(r, d))
    try {
      const res = await fetch(`${serverUrl()}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await checkedToken()}` },
        signal: AbortSignal.timeout(5000),
      })
      if (res.ok) return true
      console.error(`[desktop] ${path} -> ${res.status}`)
    } catch (e) {
      console.error(`[desktop] ${path} failed:`, e)
    }
  }
  return false
}

async function setAll(halted: boolean): Promise<void> {
  setHalted(halted) // local file first: works even if the server is down
  state.halted = halted
  state.stopFailed = false
  emitState()
  if (await post(halted ? '/api/stop-all' : '/api/resume')) return
  // The local flag is set (the daemon halts), but the server never confirmed: say so instead of showing "Stopped".
  state.stopFailed = true
  emitState()
  throw new Error(halted ? 'Stop failed: the server did not confirm' : 'Resume failed: the server did not confirm')
}

export const stopAll = () => setAll(true)
export const resume = () => setAll(false)
