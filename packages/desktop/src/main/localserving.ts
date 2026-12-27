import { isTailnetBindHost, type BindStatus, type ComputerCode, type Device, type LocalComputer, type LocalServing, type PairStartResponse } from '@boathouse/protocol'
import { hostname } from 'node:os'
import { encodeJoin } from '@boathouse/protocol/joinlink'
// "Let other computers use this server": the LOCAL server's Tailscale listener and a pairing code for another computer's daemon. Always the local server and its owner token,
// whichever backend is active, so the Mac can offer its own server to sliger while it works on sliger's. Pure (fetch and tailscale injected) so it can be unit-tested.

export interface ServingDeps {
  localUrl: string
  localToken(): string | Promise<string>
  fetch: typeof fetch
  tailscaleIp(): Promise<{ installed: boolean; ip?: string }>
  reachable(ip: string): Promise<boolean>
}

const call = async <T>(d: ServingDeps, method: string, path: string, body?: unknown): Promise<T> => {
  const r = await d.fetch(`${d.localUrl}${path}`, { method, headers: { authorization: `Bearer ${await d.localToken()}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(8000) })
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null
  if (!r.ok || !j) throw new Error(j?.error ?? `The local server said no (${r.status})`)
  return j
}
const port = (d: ServingDeps) => new URL(d.localUrl).port || '80'

/** Whether other computers on the tailnet can reach this server now, and at what address. */
export async function servingStatus(d: ServingDeps): Promise<LocalServing> {
  const ts = await d.tailscaleIp()
  if (!ts.installed) return { state: 'no-tailscale' }
  if (!ts.ip) return { state: 'no-address' }
  let bind: BindStatus
  try { bind = await call<BindStatus>(d, 'GET', '/api/bind') } catch { return { state: 'server-down', ip: ts.ip } }
  const live = !!(bind.tailnetIp && bind.hosts.includes(bind.tailnetIp))
  if (!live) return { state: bind.restartRequired || bind.tailnetIp ? 'restart' : 'off', ip: ts.ip }
  const address = `http://${bind.tailnetIp}:${port(d)}`
  const auto = await call<{ on?: boolean }>(d, 'GET', '/api/devices/pair/tailnet').catch(() => null)
  return { state: 'on', ip: ts.ip, address, reachable: await d.reachable(bind.tailnetIp!), ...(typeof auto?.on === 'boolean' ? { autoPair: auto.on } : {}) }
}

/** Sets the local server's Tailscale listener to this computer's tailnet address (adds a listener on the tailnet only; loopback stays). */
export async function enableServing(d: ServingDeps): Promise<LocalServing> {
  const ts = await d.tailscaleIp()
  if (!ts.installed || !ts.ip || !isTailnetBindHost(ts.ip)) return servingStatus(d)
  await call<BindStatus>(d, 'PUT', '/api/bind', { host: ts.ip })
  return servingStatus(d)
}

/** Pairing without a code for the owner's own Tailscale computers (the server checks whose they are). */
export async function setAutoPair(d: ServingDeps, on: boolean): Promise<LocalServing> {
  await call(d, 'PUT', '/api/devices/pair/tailnet', { on })
  return servingStatus(d)
}

/** A one-time owner-grant code (never secrets) for another computer's daemon, with the command to run there. Refuses unless the server is reachable on the tailnet. */
export async function mintComputerCode(d: ServingDeps): Promise<ComputerCode> {
  const s = await servingStatus(d)
  if (s.state !== 'on' || !s.address) throw new Error('Turn on "Let other computers use this server" first.')
  // No label: the computer names itself (its host name, or join --label), not "Computer" for every one.
  const c = await call<PairStartResponse>(d, 'POST', '/api/devices/pair/start', { url: s.address, grant: 'owner', secrets: false })
  return { address: s.address, code: c.code, expiresAt: c.expiresAt, command: `boathouse-daemon join ${s.address} ${c.code}`, link: encodeJoin([{ name: hostname().replace(/\.local$/, ''), url: s.address, code: c.code }]) }
}

/** Computers paired with the local server (no phones, not the home computer): the Add a computer dialog polls this to show the new one pair and connect. */
export async function localComputers(d: ServingDeps): Promise<LocalComputer[]> {
  const all = await call<Device[]>(d, 'GET', '/api/devices')
  return all.filter((x) => x.kind === 'computer').map((x) => ({ id: x.id, label: x.label, online: x.online }))
}
