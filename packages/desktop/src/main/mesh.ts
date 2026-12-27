import type { Backend, CredentialResponse, DaemonServer } from '@boathouse/protocol'
// The daemon serves every server in the list, not only the active one. Pure (fetch and tokens injected) so it can be unit-tested; daemon.ts hands the result over IPC.
// Each credential is minted with that server's own token (the local owner token, or this computer's device token on a remote): a device may mint only its own credential, and the token itself never leaves main.

export interface MeshDeps {
  backends: readonly Backend[]
  /** Where the local server answers (a Backend's url for `local` is the same). */
  localToken(): string | Promise<string>
  machineId: string
  label: string
  fetch: typeof fetch
  /** Credentials already minted, keyed by backend id + url + token: minting replaces the one the server holds, so it is done once per server, not per update. */
  cache: Map<string, string>
  /** Server urls whose cached credential was rejected: mint these again. */
  stale?: ReadonlySet<string>
  log?: (m: string) => void
}

const keyOf = (b: Backend): string => `${b.id}\n${b.url}\n${b.token}`
const norm = (u: string): string => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, '') } catch { return u } }

/** A credential per reachable server; one that cannot be minted now (offline, revoked) is left out and tried again next time. */
export async function buildServers(d: MeshDeps): Promise<DaemonServer[]> {
  const out = await Promise.all(d.backends.filter((b) => !b.noServe).map(async (b): Promise<DaemonServer | null> => {
    const k = keyOf(b)
    if (!d.stale?.has(norm(b.url)) && d.cache.has(k)) return { url: b.url, credential: d.cache.get(k)! }
    try {
      const token = b.kind === 'local' ? await d.localToken() : b.token
      const r = await d.fetch(`${b.url.replace(/\/+$/, '')}/api/uc/credential`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ machineId: d.machineId, label: d.label }), signal: AbortSignal.timeout(8000) })
      if (!r.ok) { d.log?.(`mesh: ${b.name} refused a credential (HTTP ${r.status})`); return null }
      const credential = ((await r.json()) as CredentialResponse).credential
      for (const c of [...d.cache.keys()]) if (c.startsWith(`${b.id}\n`)) d.cache.delete(c) // an old token's credential for this backend is dead
      d.cache.set(k, credential)
      return { url: b.url, credential }
    } catch (e) { d.log?.(`mesh: ${b.name} not reachable: ${(e as Error).message}`); return null }
  }))
  return out.filter((s): s is DaemonServer => s !== null)
}

/** Keeps a remote's device token from idling out (30 days) while its server is not the active one: any authenticated call slides the expiry. */
export async function touchRemotes(backends: readonly Backend[], f: typeof fetch): Promise<void> {
  await Promise.all(backends.filter((b) => b.kind === 'remote').map((b) => f(`${b.url.replace(/\/+$/, '')}/api/devices/me`, { headers: { authorization: `Bearer ${b.token}` }, signal: AbortSignal.timeout(8000) }).catch(() => undefined)))
}

export const sameServers = (a: readonly DaemonServer[], b: readonly DaemonServer[]): boolean => JSON.stringify([...a].sort((x, y) => x.url.localeCompare(y.url))) === JSON.stringify([...b].sort((x, y) => x.url.localeCompare(y.url)))
