import type { Backend, JoinBundle, JoinNode } from '@boathouse/protocol'
import { isTailnetBindHost } from '@boathouse/protocol'
import { isPairableUrl } from './remote'
// "Scan one QR to join every node": a link carrying a one-time pairing code for each server this computer knows. Pure (fetch and tokens injected) so it can be unit-tested.

export const JOIN_MAX_NODES = 16
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const hostOf = (url: string): string => { try { return new URL(url).hostname } catch { return '' } }

/** boathouse://join?v=1&n=<base64url(JSON [{name,url,code}])>. */
export function encodeJoin(nodes: readonly JoinNode[]): string {
  const n = Buffer.from(JSON.stringify(nodes.map(({ name, url, code }) => ({ name: name.slice(0, 40), url, code })))).toString('base64url')
  return `boathouse://join?v=1&n=${n}`
}

/** The nodes in a join link; anything malformed, oversize, of another version, or pointing somewhere unpairable is undefined. */
export function parseJoin(link: string): JoinNode[] | undefined {
  try {
    const u = new URL(link.trim())
    const n = u.searchParams.get('n')
    if (u.protocol !== 'boathouse:' || u.host !== 'join' || u.searchParams.get('v') !== '1' || !n || n.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(n)) return undefined
    const arr = JSON.parse(Buffer.from(n, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(arr) || !arr.length || arr.length > JOIN_MAX_NODES) return undefined
    const out: JoinNode[] = []
    for (const x of arr as Array<Partial<JoinNode>>) {
      if (typeof x?.url !== 'string' || typeof x.code !== 'string' || typeof x.name !== 'string' || !isPairableUrl(x.url) || !/^(\d{6}|\d{8})$/.test(x.code)) return undefined
      out.push({ name: x.name.slice(0, 40) || hostOf(x.url), url: x.url.replace(/\/+$/, ''), code: x.code })
    }
    return out
  } catch { return undefined }
}

export interface MintDeps {
  backends: readonly Backend[]
  localUrl: string
  localToken(): string
  fetch: typeof fetch
  now?: () => number
}

const FIVE_MIN = 5 * 60_000

/** One pairing code per reachable node (owner grant, never secrets). Minted with each node's own credential: the local owner token here, this computer's device token on a remote. */
export async function mintJoinBundle(d: MintDeps, label = 'Phone'): Promise<JoinBundle> {
  const included: JoinBundle['included'] = [], skipped: JoinBundle['skipped'] = [], nodes: JoinNode[] = []
  let expiresAt = Infinity
  const post = (base: string, token: string, url: string) => d.fetch(`${base}/api/devices/pair/start`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url, grant: 'owner', secrets: false, label }), signal: AbortSignal.timeout(5000) })
  await Promise.all(d.backends.map(async (b) => {
    const skip = (reason: string) => { skipped.push({ name: b.name, reason }) }
    let reach: string, base: string, token: string
    if (b.kind === 'local') {
      try { token = d.localToken() } catch { return skip('Not running') }
      base = d.localUrl
      const bind = await d.fetch(`${base}/api/bind`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { hosts?: string[]; tailnetIp?: string } | null
      if (!bind) return skip('Not answering')
      const ip = bind.tailnetIp && bind.hosts?.includes(bind.tailnetIp) && isTailnetBindHost(bind.tailnetIp) ? bind.tailnetIp : undefined
      if (!ip) return skip('Only reachable on this computer')
      reach = `http://${ip}:${new URL(d.localUrl).port || '80'}`
    } else {
      if (LOOPBACK.has(hostOf(b.url))) return skip('Only reachable on this computer')
      base = reach = b.url; token = b.token
    }
    try {
      const r = await post(base, token, reach)
      if (r.status === 401 || r.status === 403) return skip('This computer is not allowed to add devices there')
      const j = (await r.json().catch(() => null)) as { code?: string; expiresAt?: number } | null
      if (!r.ok || !j?.code) return skip(`Failed (${r.status})`)
      nodes.push({ name: b.name, url: reach, code: j.code })
      included.push({ name: b.name, url: reach })
      expiresAt = Math.min(expiresAt, j.expiresAt ?? (d.now ?? Date.now)() + FIVE_MIN)
    } catch { skip('Not answering') }
  }))
  // keep the list's order (local first) whatever order the requests finished in
  const order = new Map(d.backends.map((b, i) => [b.name, i]))
  nodes.sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0))
  included.sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0))
  return { link: nodes.length ? encodeJoin(nodes) : '', expiresAt: nodes.length ? expiresAt : 0, included, skipped }
}
