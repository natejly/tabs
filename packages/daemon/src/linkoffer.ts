import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { serverAt } from '@boathouse/protocol/dataroot'
import { ownServerProof } from '@boathouse/protocol/proof'
import { serverKey } from './servers.js'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Where this computer's own server may listen: the port it wrote down at start, then the configured address when it is loopback, else that port here (the proof is answered to this computer only), then PORT or 4000.
 * An address proves nothing (a tunnel or another copy of Tabs can hold the port): `ownServer` asks before the owner token goes anywhere.
 */
export function ownServerUrls(serverUrl: string, root: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const local = `http://localhost:${env.PORT || 4000}`, wrote = serverAt(root)?.port
  let u: URL | undefined
  try { u = new URL(serverUrl) } catch { /* not an address */ }
  const given = u && LOOPBACK.has(u.hostname) ? [serverUrl.replace(/\/+$/, '')] : u?.protocol === 'http:' ? [...new Set([`http://localhost:${u.port || 80}`, local])] : [local]
  const here = `http://localhost:${wrote}`
  return wrote && !given.some((x) => serverKey(x) === serverKey(here)) ? [here, ...given] : given
}

/** The one of `urls` that proved it is the server using `root`: the only place the owner token in `<root>/server.json` may go. Throws with the reason when none did. */
export async function ownServer(root: string, urls: readonly string[], f: typeof fetch = fetch): Promise<string> {
  const why: string[] = []
  for (const u of urls) {
    const p = await ownServerProof(u, root, f)
    if (p === 'proved') return u
    why.push(p === 'down' ? `no server answers at ${u}${serverAt(root) ? '' : ' (if it uses another port, restart Tabs once so this finds it)'}` : p === 'stranger' ? `the server at ${u} is not the one that uses ${root}` : `the server at ${u} did not prove it uses ${root} (restart Tabs there if it was updated just now)`)
  }
  throw new Error(`${why.join('; ')}; this computer's owner token was not sent`)
}

/**
 * What a `link_offer` frame asks for: this computer's own Tabs server (owner token in `<root>/server.json`, the same one the daemon uses to join it) makes a one-time pairing code
 * limited to coding sessions (scope `code`). The code, the server's port and this computer's addresses go back to the asker, which decides which address it may use
 * (https, loopback or a tailnet only). No token ever leaves this computer.
 */
export function makeLinkOffer(root: string, urls: readonly string[], f: typeof fetch = fetch, ifaces: typeof networkInterfaces = networkInterfaces): () => Promise<{ port: number; addrs: string[]; code: string }> {
  return async () => {
    const u = new URL(await ownServer(root, urls, f))
    const token = (JSON.parse(readFileSync(join(root, 'server.json'), 'utf8')) as { token: string }).token
    const r = await f(`${u.origin}/api/devices/pair/start`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: u.origin, grant: 'owner', scope: 'code' }), signal: AbortSignal.timeout(8000) })
    if (!r.ok) throw new Error(`pair/start ${r.status}`)
    const { code } = (await r.json()) as { code?: string }
    if (!code) throw new Error('no code')
    const addrs = Object.values(ifaces()).flatMap((l) => l ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
    return { port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), addrs: [...new Set([...addrs, '127.0.0.1'])], code }
  }
}
