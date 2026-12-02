import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'

/**
 * What a `link_offer` frame asks for: this computer's own Tabs server (owner token in `<root>/server.json`, the same one the daemon uses to join it) makes a one-time pairing code
 * limited to coding sessions (scope `code`). The code, the server's port and this computer's addresses go back to the asker, which decides which address it may use
 * (https, loopback or a tailnet only). No token ever leaves this computer.
 */
export function makeLinkOffer(root: string, serverUrl: string, f: typeof fetch = fetch, ifaces: typeof networkInterfaces = networkInterfaces): () => Promise<{ port: number; addrs: string[]; code: string }> {
  return async () => {
    const token = (JSON.parse(readFileSync(join(root, 'server.json'), 'utf8')) as { token: string }).token
    const u = new URL(serverUrl)
    const r = await f(`${u.origin}/api/devices/pair/start`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: u.origin, grant: 'owner', scope: 'code' }), signal: AbortSignal.timeout(8000) })
    if (!r.ok) throw new Error(`pair/start ${r.status}`)
    const { code } = (await r.json()) as { code?: string }
    if (!code) throw new Error('no code')
    const addrs = Object.values(ifaces()).flatMap((l) => l ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
    return { port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), addrs: [...new Set([...addrs, '127.0.0.1'])], code }
  }
}
