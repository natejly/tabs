import type { Backend, CredentialResponse, DaemonServer } from '@boathouse/protocol'
import { isPairableUrl } from '@boathouse/protocol/joinlink'
import { deviceProof, provenAddress } from '@boathouse/protocol/proof'
import { otherAddresses, servable } from './backends'
// The daemon serves every server in the list, not only the active one. Pure (fetch and tokens injected) so it can be unit-tested; daemon.ts hands the result over IPC.
// Each credential is minted with that server's own token (the local owner token, or this computer's device token on a remote): a device may mint only its own credential, and the token itself never leaves main.

export interface MeshDeps {
  backends: readonly Backend[]
  /** The owner token, once the local server proved it is this computer's own; throws when it did not (a Backend's url for `local` is where it was asked). */
  localToken(): string | Promise<string>
  machineId: string
  label: string
  fetch: typeof fetch
  /** Credentials already minted, keyed by backend id + url + token: minting replaces the one the server holds, so it is done once per server, not per update. */
  cache: Map<string, string>
  /** Ids of servers that said their owner removed this computer there (kept up to date here): what runs here for them ends. One that only does not answer is not in it. */
  refused?: Set<string>
  /** Server urls whose cached credential was rejected: mint these again. */
  stale?: ReadonlySet<string>
  /** The address this run reaches a server at, when it is not the stored one (it proved it is that server, server.ts pickHomeRoute): tried first, and then the stored one has to prove itself too. */
  via?: { id: string; url: string }
  /** The list as it is now: a server the owner removed or said no to while the others were being asked is left out. */
  latest?(): readonly Backend[]
  log?: (m: string) => void
}

const keyOf = (b: Backend, url: string): string => `${b.id}\n${url}\n${b.token}`
const norm = (u: string): string => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, '') } catch { return u } }

/**
 * A credential per reachable server; one that cannot be minted now (offline, revoked) is left out and tried again next time.
 * The device token was given at the stored address. Any other one gets it only after it proved it is that server; one that does not is skipped, whatever it answers.
 * "Your owner removed this computer" is that server's answer too, at whichever address: it is in `refused` then.
 */
export async function buildServers(d: MeshDeps): Promise<DaemonServer[]> {
  const mint = async (b: Backend, url: string): Promise<string | null> => {
    try {
      const token = b.kind === 'local' ? await d.localToken() : b.token
      const r = await d.fetch(`${url.replace(/\/+$/, '')}/api/uc/credential`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ machineId: d.machineId, label: d.label }), signal: AbortSignal.timeout(8000) })
      if (r.status === 401 || r.status === 403) {
        d.log?.(`mesh: ${b.name} refused a credential`)
        d.cache.delete(keyOf(b, url))
        if (d.refused && b.kind === 'remote' && (await deviceProof(url, b.token, d.fetch)) === 'revoked') d.refused.add(b.id)
        return null
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`) // a proxy with nothing behind it, or another app: not that server's answer
      const credential = ((await r.json()) as CredentialResponse).credential
      for (const c of [...d.cache.keys()]) if (c.startsWith(`${b.id}\n`)) d.cache.delete(c) // an old token's credential for this backend is dead
      d.cache.set(keyOf(b, url), credential)
      d.refused?.delete(b.id)
      return credential
    } catch (e) { d.log?.(`mesh: ${b.name} not reachable at ${url}: ${(e as Error).message}`); return null }
  }
  const out = await Promise.all(servable(d.backends).map(async (b): Promise<{ b: Backend; s: DaemonServer } | null> => {
    const served = (url: string, credential: string) => ({ b, s: { id: b.id, url, credential, ...otherAddresses(b, d.backends, url), ...(b.kind === 'local' ? { own: true as const } : {}) } })
    const say = (u: string) => deviceProof(u, b.token, d.fetch)
    const removed = (): null => { d.log?.(`mesh: ${b.name} removed this computer`); for (const c of [...d.cache.keys()]) if (c.startsWith(`${b.id}\n`)) d.cache.delete(c); d.refused?.add(b.id); return null }
    const via = d.via?.id === b.id && norm(d.via.url) !== norm(b.url) ? d.via.url : undefined
    const all = [...(via ? [via] : []), b.url, ...(b.routes ?? []).filter(isPairableUrl)]
    const using = all.find((u) => d.cache.has(keyOf(b, u))) // the address the daemon is on
    if (using && !d.stale?.has(norm(using))) {
      const kept = served(using, d.cache.get(keyOf(b, using))!), others = [...new Map(all.map((u) => [norm(u), u])).values()].filter((u) => norm(u) !== norm(using))
      const now = b.kind === 'remote' && others.length ? await say(using) : 'proved'
      if (now === 'proved') return kept
      const said = await Promise.all(others.map(say)), to = others.find((_, i) => said[i] === 'proved')
      if (!to) return [now, ...said].includes('revoked') ? removed() : kept
      if ((await say(using)) === 'proved') return kept // asked twice: a moment without an answer moves nothing
      const c = await mint(b, to)
      return c ? served(to, c) : kept
    }
    const order = [...new Map([...(using ? [using] : []), ...all].map((u) => [norm(u), u])).values()]
    const proofs = new Map(order.filter((u) => b.kind === 'remote' && (via || norm(u) !== norm(b.url))).map((u) => [u, say(u)]))
    for (const u of order) {
      if (proofs.has(u) && (await proofs.get(u)) !== 'proved') continue
      const c = await mint(b, u)
      if (c) return served(u, c)
    }
    return (await Promise.all(proofs.values())).includes('revoked') ? removed() : null
  }))
  const now = d.latest && servable(d.latest())
  return out.flatMap((x) => (x && (!now || now.some((b) => b.id === x.b.id && b.token === x.b.token)) ? [x.s] : []))
}

/**
 * The credential the daemon starts with, or why not to start yet. The active server must answer (at any of its addresses), else a daemon would run for nowhere.
 * One the owner said may not run things here is never asked for one, and must not keep the others from being served: not those in the list, nor those joined in the terminal, which the daemon adds itself.
 */
export function startCredential(servers: readonly DaemonServer[], active: { urls: readonly string[]; /** Or its owner removed this computer there. */ noServe?: boolean }): { credential: string } | { error: string } {
  const own = servers.find((s) => active.urls.some((u) => [s.url, ...(s.also ?? [])].some((x) => norm(u) === norm(x)))) ?? (active.noServe ? servers[0] ?? { credential: '' } : undefined)
  return own ? { credential: own.credential } : { error: `could not get a credential from ${norm(active.urls[0] ?? '')}` }
}

/** Keeps a remote's device token from idling out (30 days) while its server is not the active one: any authenticated call slides the expiry. */
export async function touchRemotes(backends: readonly Backend[], f: typeof fetch): Promise<void> {
  await Promise.allSettled(backends.filter((b) => b.kind === 'remote').map(async (b) => f(`${(await provenAddress([b.url, ...(b.routes ?? []).filter(isPairableUrl)], b.token, undefined, f)).replace(/\/+$/, '')}/api/devices/me`, { headers: { authorization: `Bearer ${b.token}` }, signal: AbortSignal.timeout(8000) })))
}

export const sameServers = (a: readonly DaemonServer[], b: readonly DaemonServer[]): boolean => JSON.stringify([...a].sort((x, y) => x.url.localeCompare(y.url))) === JSON.stringify([...b].sort((x, y) => x.url.localeCompare(y.url)))

/** What the daemon decides by besides the servers it is sent: which entries there are, which may run things here, and which removed this computer. A server that is off is not among those sent, so a change to it shows only here. */
export const standing = (backends: readonly Backend[], refused: ReadonlySet<string>): string => JSON.stringify(backends.map((b) => [b.id, !!b.noServe, refused.has(b.id)]))
