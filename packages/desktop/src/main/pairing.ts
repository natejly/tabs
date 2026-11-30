import { hostname } from 'node:os'
import { BrowserWindow, dialog } from 'electron'
import type { PairGrant } from '@boathouse/protocol'
import { machineId } from './daemon'
import { addBackend } from './local-settings'
import { nameForUrl } from './backends'
import { switchBackend } from './workspaceMain'
import { isPairableUrl, normalizeServerUrl } from './remote'

/** Native yes/no before this computer is paired with another server; the renderer cannot answer it. What the code grants is not known until it is redeemed, so the result says it afterwards. */
export async function confirmServerSwitch(url: string): Promise<boolean> {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  const opts = { type: 'question' as const, message: `Pair this computer with ${host}?`, detail: `${url}\n\nOnce you switch to it, Tabs on this computer will use that server and run the commands it sends. Only continue if you set this up yourself.`, buttons: ['Pair', 'Cancel'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
}

/** Redeems a pairing code; on success the server is added to the backends list with this desktop's own device token (the same URL updates its token), then the owner is asked whether to switch to it now. */
export async function pairWithHome(s: { url: string; code: string }): Promise<{ ok: boolean; error?: string; grant?: PairGrant; secrets?: boolean; backendId?: string; name?: string }> {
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
    const grant = j.grant === 'owner' ? 'owner' as const : 'device' as const // the grant is the server's answer, shown after the fact; the code's minter chose it
    const health = await fetch(`${n.url}/health`, { signal: AbortSignal.timeout(3000) }).then((h) => h.json()).catch(() => null)
    const name = nameForUrl(n.url, health)
    const backendId = addBackend({ url: n.url, token: j.deviceToken, name, grant, secrets: j.secrets === true })
    const win = BrowserWindow.getFocusedWindow()
    const ask = { type: 'question' as const, message: `Paired with ${name}`, detail: 'Switch to it now? Tabs restarts to connect to it. You can switch any time from the backend menu.', buttons: ['Switch now', 'Not now'], defaultId: 1, cancelId: 1 }
    const now = (await (win ? dialog.showMessageBox(win, ask) : dialog.showMessageBox(ask))).response === 0
    if (now) setTimeout(() => switchBackend(backendId), 300) // after the reply reaches the renderer
    return { ok: true, grant, secrets: j.secrets === true, backendId, name }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : "Can't reach that address" }
  }
}
