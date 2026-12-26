import { hostname } from 'node:os'
import { BrowserWindow, dialog } from 'electron'
import type { JoinResult, PairGrant } from '@boathouse/protocol'
import { machineId, syncDaemonServers } from './daemon'
import { addBackend, getBackendState } from './local-settings'
import { mintJoinBundle, parseJoin } from './join'
import { readLocalToken, serverToken, serverUrl } from './server'
import { reusablePairing } from './handoff'
import { dataRoot } from './paths'
import { instanceNameOf, nameForUrl } from './backends'
import { switchBackend } from './workspaceMain'
import { pairRequestText } from './pairtext'
import { isPairableUrl, LOCAL_URL, normalizeServerUrl } from './remote'

/** Native yes/no before this computer is paired with another server; the renderer cannot answer it. What the code grants is not known until it is redeemed, so the result says it afterwards. */
export async function confirmServerSwitch(url: string): Promise<boolean> {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  const opts = { type: 'question' as const, message: `Pair this computer with ${host}?`, detail: `${url}\n\nOnce you switch to it, Tabs on this computer will use that server and run the commands it sends. Only continue if you set this up yourself.`, buttons: ['Pair', 'Cancel'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
}

/** Redeems a pairing code; on success the server is added to the backends list with this desktop's own device token (the same URL updates its token), then the owner is asked whether to switch to it now. */
export async function pairWithHome(s: { url: string; code?: string }): Promise<{ ok: boolean; error?: string; grant?: PairGrant; secrets?: boolean; backendId?: string; name?: string }> {
  const n = normalizeServerUrl(String(s?.url))
  if ('error' in n) return { ok: false, error: n.error } // warning (http to non-local) is ignored: Tailscale serve is https
  if (!isPairableUrl(n.url)) return { ok: false, error: 'Pairing needs https (or http to a Tailscale address)' }
  if (!(await confirmServerSwitch(n.url))) return { ok: false, error: 'Cancelled' }
  try {
    const reuse = await reusablePairing(dataRoot(), n.url, machineId())
    let j: { deviceToken?: string; error?: string; message?: string; grant?: PairGrant; secrets?: boolean } | null
    if (reuse) j = { deviceToken: reuse.token, grant: reuse.grant, secrets: false } // the code stays unspent
    else {
      const r = await fetch(`${n.url}/pair/${s.code === undefined ? 'tailnet' : 'complete'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(s.code === undefined ? {} : { code: String(s.code).trim() }), label: hostname(), platform: process.platform, machineId: machineId() }),
        signal: AbortSignal.timeout(15_000),
      })
      j = (await r.json().catch(() => null)) as typeof j
      if (!r.ok || !j?.deviceToken) return { ok: false, error: j?.error ?? j?.message ?? `Pairing failed (${r.status})` }
    }
    if (!j?.deviceToken) return { ok: false, error: 'Pairing failed' }
    const grant = j.grant === 'owner' ? 'owner' as const : 'device' as const // the grant is the server's answer, shown after the fact; the code's minter chose it
    const health = await fetch(`${n.url}/health`, { signal: AbortSignal.timeout(3000) }).then((h) => h.json()).catch(() => null)
    const name = nameForUrl(n.url, health)
    const backendId = addBackend({ url: n.url, token: j.deviceToken, name, grant, secrets: j.secrets === true })
    void syncDaemonServers().catch(() => {}) // the daemon serves this server too, no relaunch
    await offerSwitch(name, backendId)
    return { ok: true, grant, secrets: j.secrets === true, backendId, name }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : "Can't reach that address" }
  }
}

async function offerSwitch(name: string, backendId: string): Promise<void> {
  const win = BrowserWindow.getFocusedWindow()
  const ask = { type: 'question' as const, message: `Paired with ${name}`, detail: 'Switch to it now? Tabs restarts to connect to it. You can switch any time from the backend menu.', buttons: ['Switch now', 'Not now'], defaultId: 1, cancelId: 1 }
  const now = (await (win ? dialog.showMessageBox(win, ask) : dialog.showMessageBox(ask))).response === 0
  if (now) setTimeout(() => switchBackend(backendId), 300) // after the reply reaches the renderer
}

/** "Add a phone" QR content: a code for every node this computer can reach. Tokens stay here. */
export const mintJoin = () => mintJoinBundle({ backends: getBackendState().backends, localUrl: LOCAL_URL, localToken: readLocalToken, fetch })

/** What the join dialog says: the origins, and that a joined server can run commands and read files here. Exported for its test. */
export const joinDetail = (nodes: readonly { name: string; url: string }[]): string => `${nodes.map((n) => `${n.name}\n${new URL(n.url).origin}`).join('\n\n')}\n\nThese servers will be able to use this computer. If you let them serve it below, they can run commands and read and write files here. Only continue if you made this link yourself.`

/** The join dialog. The "run commands and access files" box is never pre-ticked: a `.ts.net` name proves nothing (anyone can publish a Funnel host under one), so the owner ticks it. Exported for its test. */
export const joinPrompt = (nodes: readonly { name: string; url: string }[]) => ({ type: 'question' as const, message: `Join ${nodes.length} server${nodes.length === 1 ? '' : 's'}?`, detail: joinDetail(nodes), buttons: ['Join', 'Cancel'], defaultId: 1, cancelId: 1, checkboxLabel: 'Let these servers run commands and access files on this computer', checkboxChecked: false })

/** Redeems a join link: pairs this computer with every node in it (one confirmation for all), adding each to the list (the same URL updates its token). Only a one-server link offers to switch to it. */
export async function joinNodes(link: string): Promise<{ ok: boolean; error?: string; results?: JoinResult[] }> {
  const nodes = parseJoin(String(link))
  if (!nodes) return { ok: false, error: 'That is not a valid join link' }
  const opts = joinPrompt(nodes)
  const win = BrowserWindow.getFocusedWindow()
  const ans = await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))
  if (ans.response !== 0) return { ok: false, error: 'Cancelled' }
  const noServe = !ans.checkboxChecked
  const results: JoinResult[] = []
  let only: { name: string; id: string } | undefined
  for (const n of nodes) { // one at a time: each node has one live code and a rate limit
    const r = { name: n.name, url: n.url }
    try {
      const reuse = await reusablePairing(dataRoot(), n.url, machineId())
      let j: { deviceToken?: string; error?: string; grant?: PairGrant; secrets?: boolean } | null
      if (reuse) j = { deviceToken: reuse.token, grant: reuse.grant, secrets: false } // joined by hand already: the code stays unspent
      else {
        const res = await fetch(`${n.url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: n.code, label: hostname(), platform: process.platform, machineId: machineId() }), signal: AbortSignal.timeout(15_000) })
        j = (await res.json().catch(() => null)) as typeof j
        if (!res.ok || !j?.deviceToken) { results.push({ ...r, ok: false, error: j?.error ?? `Pairing failed (${res.status})` }); continue }
      }
      if (!j?.deviceToken) continue
      const health = await fetch(`${n.url}/health`, { signal: AbortSignal.timeout(3000) }).then((h) => h.json()).catch(() => null)
      const name = instanceNameOf(health) ?? n.name
      only = { name, id: addBackend({ url: n.url, token: j.deviceToken, name, grant: j.grant === 'owner' ? 'owner' : 'device', secrets: j.secrets === true, noServe }) }
      void syncDaemonServers().catch(() => {})
      results.push({ ...r, ok: true })
    } catch (e) { results.push({ ...r, ok: false, error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : "Can't reach that address" }) }
  }
  if (nodes.length === 1 && only) await offerSwitch(only.name, only.id) // a one-server link is "use that server": offer it, as a code does
  return { ok: results.some((x) => x.ok), results }
}

/** A `tabs` command asked for a pairing code. It stays inert until this dialog says yes: the command's own token cannot answer it. Deny is the default. */
const asked = new Set<string>() // a request is asked once, whether the live event or the catch-up read finds it first
export async function askPairRequest(raw: unknown): Promise<void> {
  const r = raw as { requestId?: unknown; grant?: unknown; label?: unknown; tag?: unknown } | null
  if (!r || typeof r.requestId !== 'string' || !/^[0-9a-f]{16}$/.test(r.requestId) || (r.grant !== 'owner' && r.grant !== 'device') || asked.has(r.requestId)) return
  asked.add(r.requestId)
  const t = pairRequestText({ grant: r.grant, ...(typeof r.label === 'string' ? { label: r.label.slice(0, 100) } : {}), ...(typeof r.tag === 'string' && /^\d{3}$/.test(r.tag) ? { tag: r.tag } : {}) })
  const opts = { type: 'warning' as const, ...t, buttons: ['Approve', 'Deny'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  const yes = (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
  try { await fetch(`${serverUrl()}/api/devices/pair/requests/${r.requestId}`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ approve: yes }), signal: AbortSignal.timeout(10_000) }) } catch { /* expired or the server went away: the code was never usable */ }
}
