import type { Backend, PairBack, PairBackOffer } from '@tabs/protocol'
import { smallJson } from '@tabs/protocol/proof'
import { isTailnetName } from '@tabs/protocol/access'
import { namesOf } from './backends'
import { localComputers, mintComputerCode, servingStatus, type ServingDeps } from './localserving'
// Pairing is one direction: this computer can use that server, and that server can run things here. This is the other direction: a code for this computer's own server goes to the paired one,
// whose app redeems it. Pure (fetch, tailscale and the clock injected) so it can be unit-tested; pairing.ts adds the dialogs.

export interface PairBackDeps extends ServingDeps { machineId: string; name: string; sleep(ms: number): Promise<void> }

const WAIT_MS = 20_000, STEP_MS = 1000

/** That computer's own id, when it says it. One from before `/me` said it tells a pairing with full control only. */
export async function machineOf(url: string, token: string, f: typeof fetch): Promise<string | undefined> {
  for (const [path, key] of [['me', 'server'], ['pair/back', 'machineId']] as const) try {
    const r = await f(`${url.replace(/\/+$/, '')}/api/devices/${path}`, { redirect: 'error', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
    const id = r.ok ? ((await smallJson(r)) as Record<string, unknown> | null)?.[key] : undefined
    if (typeof id === 'string' && id) return isTailnetName(id) ? undefined : id
  } catch { return undefined }
  return undefined
}

/** Offers this computer's server to the paired one and waits a little for its app to take it. `machineId` is that computer's own id, once it said it. */
export async function pairBack(d: PairBackDeps, b: Pick<Backend, 'url' | 'token' | 'grant' | 'routes'>): Promise<{ back: PairBack; machineId?: string }> {
  if (b.grant !== 'owner' || !b.token) return { back: 'limited' }
  const there = async (method: string, body?: unknown) => d.fetch(`${b.url.replace(/\/+$/, '')}/api/devices/pair/back`, { method, redirect: 'error', headers: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000) })
  let machineId: string | undefined
  const here = async () => !!machineId && (await localComputers(d)).some((x) => x.id === machineId)
  try {
    const who = await there('GET')
    if (who.status === 404) return { back: 'old' }
    if (who.status === 401) return { back: 'ended' }
    if (!who.ok) return { back: 'failed' }
    const id = ((await smallJson(who)) as { machineId?: unknown } | null)?.machineId
    if (typeof id === 'string' && id && !isTailnetName(id)) machineId = id
    const say = (back: PairBack) => ({ back, ...(machineId ? { machineId } : {}) })
    if (await here()) return say('both')
    if ((await servingStatus(d)).state !== 'on') return say('off')
    const c = await mintComputerCode(d, namesOf({ url: b.url, ...(b.routes ? { routes: b.routes } : {}), ...(machineId ? { machineId } : {}) }))
    const r = await there('POST', { url: c.address, code: c.code, name: d.name, machineId: d.machineId })
    if (!r.ok) return say('failed')
    if (((await smallJson(r)) as { ask?: unknown } | null)?.ask === true) return say('asked') // someone has to answer there: do not hold this app up
    for (let t = 0; t < WAIT_MS; t += STEP_MS) {
      await d.sleep(STEP_MS)
      if (await here()) return say('both')
    }
    return say('waiting')
  } catch { return { back: 'failed', ...(machineId ? { machineId } : {}) } }
}

const CODE = /^\d{6,8}$/
/** The offers waiting at this computer's own server, each handed over once. Empty when there are none or the server is not there. */
export async function claimOffers(d: Pick<ServingDeps, 'localUrl' | 'localToken' | 'fetch'>): Promise<PairBackOffer[]> {
  const call = async (method: string, path: string): Promise<unknown> => {
    const r = await d.fetch(`${d.localUrl}/api/devices/pair/back/${path}`, { method, headers: { authorization: `Bearer ${await d.localToken()}` }, signal: AbortSignal.timeout(4000) })
    return r.ok ? r.json() : null
  }
  try {
    if (!((await call('GET', 'waiting')) as { waiting?: number } | null)?.waiting) return []
    const l = await call('POST', 'claim')
    return (Array.isArray(l) ? l : []).filter((o): o is PairBackOffer => typeof o?.url === 'string' && typeof o.name === 'string' && typeof o.machineId === 'string' && typeof o.code === 'string' && CODE.test(o.code)).map((o) => ({ ...o, name: o.name.slice(0, 60), ask: o.ask !== false }))
  } catch { return [] }
}
