import { isTailnetBindHost, type BindStatus, type ComputerCode, type Device, type LocalComputer, type LocalServing, type PairStartResponse } from '@tabs/protocol'
import { hostname } from 'node:os'
import { encodeJoin } from '@tabs/protocol/joinlink'
import type { Ended } from '@tabs/protocol/access'
import type { KeepOut } from './backends'
// "Let other computers use this server": the LOCAL server's Tailscale listener and a pairing code for another computer's daemon. Always the local server and its owner token,
// whichever backend is active, so the Mac can offer its own server to sliger while it works on sliger's. Pure (fetch and tailscale injected) so it can be unit-tested.

export interface ServingDeps {
  localUrl: string
  /** The owner token; throws unless the server at `localUrl` proved it is this computer's own. */
  localToken(): string | Promise<string>
  fetch: typeof fetch
  tailscaleIp(): Promise<{ installed: boolean; ip?: string }>
  reachable(ip: string): Promise<boolean>
}

const call = async <T>(d: ServingDeps, method: string, path: string, body?: unknown): Promise<T> => {
  const r = await d.fetch(`${d.localUrl}${path}`, { method, headers: { authorization: `Bearer ${await d.localToken()}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(8000) })
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null
  if (!r.ok || !j) throw Object.assign(new Error(j?.error ?? `The local server said no (${r.status})`), { status: r.status })
  return j
}
const port = (d: ServingDeps) => new URL(d.localUrl).port || '80'

/** Whether other computers on the tailnet can reach this server now, and at what address. `restart` with an address: it is still at that one, which this computer no longer has (keepAddress). */
export async function servingStatus(d: ServingDeps): Promise<LocalServing> {
  const ts = await d.tailscaleIp()
  if (!ts.installed) return { state: 'no-tailscale' }
  if (!ts.ip) return { state: 'no-address' }
  let bind: BindStatus
  try { bind = await call<BindStatus>(d, 'GET', '/api/bind') } catch { return { state: 'server-down', ip: ts.ip } }
  const live = !!(bind.tailnetIp && bind.hosts.includes(bind.tailnetIp))
  const said = await call<{ on?: boolean }>(d, 'GET', '/api/devices/pair/tailnet').catch(() => null), auto = typeof said?.on === 'boolean' ? { autoPair: said.on } : {}
  const at = `http://${bind.tailnetIp}:${port(d)}`
  if (bind.tailnetIp && bind.tailnetIp !== ts.ip) return { state: 'restart', ip: ts.ip, address: at, ...auto }
  if (!live) return { state: bind.taken ? 'taken' : bind.restartRequired || bind.tailnetIp ? 'restart' : 'off', ip: ts.ip, ...auto }
  return { state: 'on', ip: ts.ip, address: at, reachable: await d.reachable(bind.tailnetIp!), ...auto }
}

/** Sets the local server's Tailscale listener to this computer's tailnet address (adds a listener on the tailnet only; loopback stays). `told`: the page with the button says that own computers then pair by themselves. */
export async function enableServing(d: ServingDeps): Promise<LocalServing> {
  const ts = await d.tailscaleIp()
  if (!ts.installed || !ts.ip || !isTailnetBindHost(ts.ip)) return servingStatus(d)
  await call<BindStatus>(d, 'PUT', '/api/bind', { host: ts.ip, told: true })
  return servingStatus(d)
}

/** The server listens at the Tailscale address it was opened with, and that can change: an open one is opened again at the address of now. It is asked every minute, so one that did not work is tried again; Tailscale only when the server is open. */
export async function keepAddress(d: ServingDeps): Promise<void> {
  const bind = await call<BindStatus>(d, 'GET', '/api/bind')
  if (!bind.tailnetIp) return
  const { ip } = await d.tailscaleIp()
  if (!ip || !isTailnetBindHost(ip) || bind.hosts.includes(ip) || (bind.taken && bind.tailnetIp === ip)) return // taken: the owner closes that program and presses Try again
  await call<BindStatus>(d, 'PUT', '/api/bind', { host: ip })
}

/** This computer's own server, as pairing by itself goes by it. Computers are groups of names (backends.ts namesOf). `wait`: the owner was not told yet that it pairs by itself. */
export interface Own { open: boolean; on: boolean; wait?: boolean; /** Whose access the owner here ended (protocol access.ts). */ ended?: Ended[]; /** Removed from this server, and when: also those that left by themselves. */ revoked: string[][]; revokedAt?: number[]; /** They can use this server; the device id is first. */ inside: string[][]; /** Those of them (device ids) that are for a part of it, such as coding sessions. */ parts?: string[]; news: News[] }
/** A computer that came in by itself, not told yet, by Tailscale's name for it. `times`: how often since the last notice. `gone`: its access has ended already. */
export interface News { id: string; name: string; times?: number; gone?: boolean }
type Said = Partial<Omit<Own, 'open'>> & { lists?: KeepOut }
const PAIRING = '/api/devices/pair/tailnet'
/** `lists`: what the server should keep out, given what it has (another computer asks the server, not the app). Asks nothing of Tailscale: this runs every minute.
 * Open means at the port the others look at (tailscale.ts computers). Undefined while the server does not answer. */
export async function ownPairing(d: ServingDeps, lists: (there: KeepOut) => KeepOut): Promise<Own | undefined> {
  try {
    const bind = await call<BindStatus>(d, 'GET', '/api/bind')
    let p = await call<Said>(d, 'GET', PAIRING)
    const now = lists(p.lists ?? { removed: [], refused: [], unsure: false })
    if (JSON.stringify(p.lists) !== JSON.stringify(now)) p = await call<Said>(d, 'PUT', PAIRING, { lists: now })
    return { open: port(d) === '4000' && !!bind.tailnetIp && bind.hosts.includes(bind.tailnetIp), on: p.on === true, ...(p.wait ? { wait: true } : {}), ...(p.ended ? { ended: p.ended } : {}), revoked: p.revoked ?? [], ...(p.revokedAt ? { revokedAt: p.revokedAt } : {}), inside: p.inside ?? [], ...(p.parts?.length ? { parts: p.parts } : {}), news: p.news ?? [] }
  } catch { return undefined }
}
/** The owner was told that own computers pair by themselves (`told`), which ones came in (`seen`: ids of news), or that the one with these names and this one can use each other (`paired`). */
export const toldOwner = (d: ServingDeps, what: { told?: true; seen?: string[]; paired?: string[] }): Promise<unknown> => call(d, 'PUT', PAIRING, what)
/** Ends a computer's access to this server, as Revoke does. */
export const endAccess = (d: ServingDeps, deviceId: string): Promise<unknown> => call(d, 'DELETE', `/api/devices/${encodeURIComponent(deviceId)}`)
/** Ends these sign-ins, and answers those that did not end. The ones for part of this server come last: a link for coding sessions that ends with its computer's access works again with it, one ended on its own does not. */
export async function endAll(d: ServingDeps, ids: readonly string[]): Promise<string[]> {
  const parts = new Set((await call<Device[]>(d, 'GET', '/api/devices').catch(() => [])).filter((x) => x.scope).map((x) => x.id)), left: string[] = []
  for (const some of [ids.filter((id) => !parts.has(id)), ids.filter((id) => parts.has(id))])
    await Promise.all(some.map((id) => endAccess(d, id).catch((e: { status?: number }) => { if (e.status !== 404) left.push(id) }))) // 404: it ended with another one of these
  return left
}
/** This computer's own word that Tabs is what asks the server at `url` to pair without a code (devices/vouch.ts). */
export const vouch = async (d: ServingDeps, url: string, machineId: string): Promise<{ nonce: string }> => ({ nonce: (await call<{ nonce: string }>(d, 'POST', '/api/devices/pair/vouch', { url, machineId })).nonce })

/** Pairing without a code for the owner's own Tailscale computers (the server checks whose they are). */
export async function setAutoPair(d: ServingDeps, on: boolean): Promise<LocalServing> {
  await call(d, 'PUT', PAIRING, { on })
  return servingStatus(d)
}

/** A one-time owner-grant code (never secrets) for another computer's daemon, with the command to run there. Refuses unless the server is reachable on the tailnet. `to`: the names of the computer the app hands it to by itself; the code goes when that one's access does. */
export async function mintComputerCode(d: ServingDeps, to?: string[]): Promise<ComputerCode> {
  const s = await servingStatus(d)
  if (s.state !== 'on' || !s.address) throw new Error('Turn on "Let other computers use this server" first.')
  // No label: the computer names itself (its host name, or join --label), not "Computer" for every one.
  const c = await call<PairStartResponse>(d, 'POST', '/api/devices/pair/start', { url: s.address, grant: 'owner', secrets: false, ...(to?.length ? { to } : {}) })
  return { address: s.address, code: c.code, expiresAt: c.expiresAt, command: `tabs-daemon join ${s.address} ${c.code}`, link: encodeJoin([{ name: hostname().replace(/\.local$/, ''), url: s.address, code: c.code }]) }
}

/** The sign-ins (device ids) with full control of this computer's own server. */
export const fullControl = async (d: ServingDeps): Promise<string[]> => (await call<Device[]>(d, 'GET', '/api/devices')).filter((x) => x.grant === 'owner' && !x.scope).map((x) => x.id)

/** Computers paired with the local server (no phones, not the home computer): the Add a computer dialog polls this to show the new one pair and connect. */
export async function localComputers(d: ServingDeps): Promise<LocalComputer[]> {
  const all = await call<Device[]>(d, 'GET', '/api/devices')
  return all.filter((x) => x.kind === 'computer').map((x) => ({ id: x.id, label: x.label, online: x.online }))
}
