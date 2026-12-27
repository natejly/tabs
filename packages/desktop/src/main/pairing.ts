import { hostname } from 'node:os'
import { BrowserWindow, dialog } from 'electron'
import type { JoinResult, PairBack, PairBackOffer, PairGrant } from '@boathouse/protocol'
import { machineId, syncDaemonServers } from './daemon'
import { addBackend, getBackendState, renameBackend, setBackendMachine } from './local-settings'
import { mintJoinBundle, parseJoin } from './join'
import { readLocalToken, serverToken, serverUrl } from './server'
import { reusablePairing } from './handoff'
import { dataRoot } from './paths'
import { instanceNameOf, nameForUrl } from './backends'
import type { ServingDeps } from './localserving'
import { nativeNote } from './notify'
import { claimOffers, pairBack } from './pairback'
import * as tailscale from './tailscale'
import { switchBackend } from './workspaceMain'
import { pairRequestText } from './pairtext'
import { pairFailure, pairTarget } from './pairaddress'
import { isPairableUrl, LOCAL_URL } from './remote'

/** Native yes/no before this computer is paired with another server; the renderer cannot answer it. What the code grants is not known until it is redeemed, so the result says it afterwards. */
export async function confirmServerSwitch(url: string): Promise<boolean> {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  const opts = { type: 'question' as const, message: `Pair this computer with ${host}?`, detail: `${url}\n\nThe two computers can then use each other: each can run Bots, commands and coding sessions on the other. The other direction needs "Let other computers use this server" to be on here. Only continue if you set this up yourself.`, buttons: ['Pair', 'Cancel'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
}

/** Redeems a pairing code; on success the server is added to the backends list with this desktop's own device token (the same URL updates its token), then the owner is asked whether to switch to it now. */
export async function pairWithHome(s: { url: string; code?: string }): Promise<{ ok: boolean; error?: string; grant?: PairGrant; secrets?: boolean; backendId?: string; name?: string; back?: PairBack }> {
  const n = await pairTarget(String(s?.url ?? ''), tailscale.ipOf)
  if ('error' in n) return { ok: false, error: n.error }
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
    const name = await nameOf(n.url, j.deviceToken)
    const backendId = addBackend({ url: n.url, token: j.deviceToken, name, grant, secrets: j.secrets === true, noServe: false }) // the question above said both ways, so an earlier unticked join link no longer holds
    void syncDaemonServers().catch(() => {}) // the daemon serves this server too, no relaunch
    const back = letItUseThis(backendId) // the other direction, while the question below is open
    await offerSwitch(name, backendId)
    return { ok: true, grant, secrets: j.secrets === true, backendId, name, back: await back }
  } catch (e) { return { ok: false, error: pairFailure(e, n.url) } }
}

/** The address of a pair link the owner said yes to, for the form to start from. The code in the link is dropped: it is typed by hand. */
let linkAddress: string | null = null
export const offerPairAddress = (url: string): void => { linkAddress = url }
export const takePairAddress = (): string | null => { const u = linkAddress; linkAddress = null; return u }

/** What that server calls itself: its /health says nothing over a network, so it is asked with the token it just gave. */
async function nameOf(url: string, token: string): Promise<string> {
  const ask = (path: string, headers: Record<string, string> = {}) => fetch(`${url}${path}`, { headers, signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null)
  return instanceNameOf(await ask('/api/instance', { authorization: `Bearer ${token}` })) ?? nameForUrl(url, await ask('/health'))
}

/** This computer's own server, whichever one is active. */
export const serving: ServingDeps = { localUrl: LOCAL_URL, localToken: readLocalToken, fetch, tailscaleIp: tailscale.tailscaleIp, reachable: (ip) => tailscale.reachable(ip, new URL(LOCAL_URL).port || String(process.env.PORT ?? 4000)) }

/** Lets a paired computer use this one as well (pairback.ts). Remembers which computer it is, and its name when the list only has an address. */
export async function letItUseThis(backendId: string): Promise<PairBack> {
  const b = getBackendState().backends.find((x) => x.id === backendId && x.kind === 'remote')
  if (!b) return 'failed'
  const r = await pairBack({ ...serving, machineId: machineId(), name: hostname().replace(/\.local$/i, ''), sleep: (ms) => new Promise((f) => setTimeout(f, ms)) }, b)
  if (r.machineId) setBackendMachine(backendId, r.machineId)
  if (b.name === new URL(b.url).host) { const n = await nameOf(b.url, b.token); if (n !== b.name) renameBackend(backendId, n) }
  return r.back
}

/** The offers other computers left at this one's server: a computer the owner's own Tailscale switch already lets in is added at once, any other after a question. The owner is told either way. */
let taking = false
export async function takeOffers(): Promise<void> {
  if (taking) return
  taking = true
  try { for (const o of await claimOffers(serving)) await takeOffer(o) } finally { taking = false }
}
async function takeOffer(o: PairBackOffer): Promise<void> {
  if (!isPairableUrl(o.url)) return
  const say = (title: string, body: string) => nativeNote({ title, body }).show()
  if (o.ask) {
    const opts = { type: 'question' as const, message: `Let this computer and ${o.name} use each other?`, detail: `${o.url}\n\n${o.name} is paired with this computer. Say yes and this one can use ${o.name} too, and ${o.name} can run Bots, commands and coding sessions here. Only continue if you set this up yourself.`, buttons: ['Pair', 'Cancel'], defaultId: 1, cancelId: 1 }
    const win = BrowserWindow.getFocusedWindow()
    if ((await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response !== 0) return
  }
  try {
    const r = await fetch(`${o.url}/pair/complete`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: o.code, label: hostname(), platform: process.platform, machineId: machineId() }), signal: AbortSignal.timeout(15_000) })
    const j = (await r.json().catch(() => null)) as { deviceToken?: string; error?: string; grant?: PairGrant } | null
    if (!r.ok || !j?.deviceToken) { if (r.status !== 409) say(`Could not pair with ${o.name}`, j?.error ?? `It answered ${r.status}.`); return } // 409: already paired, nothing to do
    addBackend({ url: o.url, token: j.deviceToken, name: o.name, grant: j.grant === 'owner' ? 'owner' : 'device', machineId: o.machineId })
    void syncDaemonServers().catch(() => {})
    say(`Paired with ${o.name}`, `This computer and ${o.name} can now use each other. Remove it in Settings > Serving.`)
  } catch { say(`Could not pair with ${o.name}`, "Its server can't be reached from here.") }
}
/** Offers go to this computer's own server, which may not be the one the app is using, so it is asked rather than listened to. */
export function watchOffers(): void { setInterval(() => void takeOffers().catch(() => {}), 4000).unref() }

async function offerSwitch(name: string, backendId: string): Promise<void> {
  const win = BrowserWindow.getFocusedWindow()
  const ask = { type: 'question' as const, message: `Paired with ${name}`, detail: 'Switch to it now? Tabs restarts to connect to it. You can switch any time from the backend menu.', buttons: ['Switch now', 'Not now'], defaultId: 1, cancelId: 1 }
  const now = (await (win ? dialog.showMessageBox(win, ask) : dialog.showMessageBox(ask))).response === 0
  if (now) setTimeout(() => switchBackend(backendId), 300) // after the reply reaches the renderer
}

/** "Add a phone" QR content: a code for every node this computer can reach. Tokens stay here. */
export const mintJoin = () => mintJoinBundle({ backends: getBackendState().backends, localUrl: LOCAL_URL, localToken: readLocalToken, fetch, serveUrl: async () => { const s = await tailscale.status(); return s.funnel ? undefined : s.serveUrl } })

/** What the join dialog says: the origins, and that a joined server can run commands and read files here. Exported for its test. */
export const joinDetail = (nodes: readonly { name: string; url: string }[]): string => `${nodes.map((n) => `${n.name}\n${new URL(n.url).origin}`).join('\n\n')}\n\nThese servers will be able to use this computer. If you let them serve it below, they can run commands and read and write files here. Only continue if you made this link yourself.`

/** The join dialog. The "run commands and access files" box is never pre-ticked: a `.ts.net` name proves nothing (anyone can publish a Funnel host under one), so the owner ticks it. Exported for its test. */
export const joinPrompt = (nodes: readonly { name: string; url: string }[]) => ({ type: 'question' as const, message: `Join ${nodes.length} server${nodes.length === 1 ? '' : 's'}?`, detail: joinDetail(nodes), buttons: ['Join', 'Cancel'], defaultId: 1, cancelId: 1, checkboxLabel: 'Let these servers run commands and access files on this computer', checkboxChecked: false })

/** Redeems a join link: pairs this computer with every node in it (one confirmation for all), adding each to the list (the same URL updates its token). Only a one-server link offers to switch to it. */
export async function joinNodes(link: string): Promise<{ ok: boolean; error?: string; results?: JoinResult[] }> {
  const nodes = parseJoin(String(link))
  if (!nodes) return { ok: false, error: 'That is not a complete join link. Copy it again from Add a computer on the other computer.' }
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
      results.push({ ...r, ok: true, backendId: only.id })
    } catch (e) { results.push({ ...r, ok: false, error: pairFailure(e, n.url) }) }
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
