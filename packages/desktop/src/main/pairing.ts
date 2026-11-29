import { hostname } from 'node:os'
import { BrowserWindow, dialog } from 'electron'
import type { PairGrant } from '@boathouse/protocol'
import { machineId } from './daemon'
import { setRemoteServer } from './local-settings'
import { isPairableUrl, normalizeServerUrl } from './remote'

/** Native yes/no before this computer is pointed at another server; the renderer cannot answer it. What the code grants is not known until it is redeemed, so the result says it afterwards. */
export async function confirmServerSwitch(url: string): Promise<boolean> {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  const opts = { type: 'question' as const, message: `Switch this computer to ${host}?`, detail: `${url}\n\nTabs on this computer will use that server and run the commands it sends. Only continue if you set this up yourself.`, buttons: ['Switch', 'Cancel'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
}

/** Redeems a pairing code with the home server; on success this desktop switches to Remote with its own device token. */
export async function pairWithHome(s: { url: string; code: string }): Promise<{ ok: boolean; error?: string; grant?: PairGrant; secrets?: boolean }> {
  const n = normalizeServerUrl(String(s?.url))
  if ('error' in n) return { ok: false, error: n.error } // warning (http to non-local) is ignored: Tailscale serve is https
  if (!isPairableUrl(n.url)) return { ok: false, error: 'Pairing needs https (or http to a Tailscale address)' }
  if (!(await confirmServerSwitch(n.url))) return { ok: false, error: 'Cancelled' }
  try {
    const r = await fetch(`${n.url}/pair/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: String(s.code).trim(), label: hostname(), platform: process.platform, machineId: machineId() }),
      signal: AbortSignal.timeout(15_000),
    })
    const j = (await r.json().catch(() => null)) as { deviceToken?: string; error?: string; message?: string; grant?: PairGrant; secrets?: boolean } | null
    if (!r.ok || !j?.deviceToken) return { ok: false, error: j?.error ?? j?.message ?? `Pairing failed (${r.status})` }
    setRemoteServer({ url: n.url, token: j.deviceToken })
    return { ok: true, grant: j.grant === 'owner' ? 'owner' : 'device', secrets: j.secrets === true } // the grant is the server's answer, shown after the fact; the code's minter chose it
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : "Can't reach that address" }
  }
}
