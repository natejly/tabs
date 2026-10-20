import { SERVER_URL } from './paths'
import { setHalted } from './local-settings'
import { readToken } from './server'
import { emitState, state } from './state'

async function post(path: string): Promise<void> {
  try {
    const res = await fetch(`${SERVER_URL}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readToken()}` },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) console.error(`[desktop] ${path} -> ${res.status}`)
  } catch (e) {
    console.error(`[desktop] ${path} failed:`, e)
  }
}

async function setAll(halted: boolean): Promise<void> {
  setHalted(halted) // local file first: works even if the server is down
  state.halted = halted
  emitState()
  await post(halted ? '/api/stop-all' : '/api/resume')
}

export const stopAll = () => setAll(true)
export const resume = () => setAll(false)
