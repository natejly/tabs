import { bannerAction, type BannerAction } from './logic'
import { setHalted } from './local-settings'
import { serverToken, serverUrl } from './server'
import { emitState, state } from './state'

/** POST with retries (backoff 0, 0.5, 1.5 s); true only when the server answered 2xx. */
async function post(path: string, delays = [0, 500, 1500]): Promise<boolean> {
  for (const d of delays) {
    if (d) await new Promise((r) => setTimeout(r, d))
    try {
      const res = await fetch(`${serverUrl()}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${serverToken()}` },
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

/** A banner's Approve or Deny button: answers through the same endpoint and hash check as the approval card. Returns what it did; 'open' (cut card) or null (gone) leave the answer to the app. */
export async function answerFromBanner(index: number, approvalId: string): Promise<BannerAction | null> {
  const headers = { authorization: `Bearer ${serverToken()}` }
  try {
    const list = await fetch(`${serverUrl()}/api/approvals`, { headers, signal: AbortSignal.timeout(5000) })
    if (!list.ok) return null
    const act = bannerAction(index, approvalId, (await list.json()) as { approvalId: string; actionHash: string; detailCut?: boolean; inline?: boolean }[])
    if (act?.kind !== 'resolve') return act
    const res = await fetch(`${serverUrl()}/api/approvals/${encodeURIComponent(approvalId)}/resolve`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ resolution: act.resolution, actionHash: act.actionHash }), signal: AbortSignal.timeout(5000) })
    return res.ok ? act : { kind: 'open' }
  } catch (e) {
    console.error('[desktop] banner action failed:', e)
    return { kind: 'open' }
  }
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
