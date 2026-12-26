import crypto from 'node:crypto'

/**
 * Is the server at `url` the one that issued `token`? Asked before a link's token goes to an address, because an address is only a hint: a tailnet IP moves to another computer, a port to another program.
 * The answer comes from GET /device-proof (devices plugin): HMAC over our nonce with sha256(token) as the key, which only a holder of the token or the issuing server's own row can compute. The token itself is never sent.
 * - `yes`: it proved it.
 * - `unknown`: a Tabs server that does not know the token (revoked, expired, or another Tabs server at that address).
 * - `old`: something without the endpoint: a Tabs server from before it, or not Tabs at all. Good enough only for a link that never proved itself.
 * - `stranger`: it answered with a wrong proof.
 * - `down`: no answer.
 */
export type Proof = 'yes' | 'unknown' | 'old' | 'stranger' | 'down'

export async function askProof(url: string, token: string, ms = 3000): Promise<Proof> {
  const key = crypto.createHash('sha256').update(token).digest('hex'), nonce = crypto.randomBytes(16).toString('hex')
  try {
    const r = await fetch(`${url}/device-proof?k=${key.slice(0, 12)}&nonce=${nonce}`, { redirect: 'manual', signal: AbortSignal.timeout(ms) })
    if (r.status >= 500) { await r.body?.cancel(); return 'down' }
    const j = (await r.json().catch(() => null)) as { proof?: unknown; error?: unknown } | null
    if (r.status === 404) return j?.error === 'Unknown' ? 'unknown' : 'old'
    if (!r.ok || typeof j?.proof !== 'string') return 'old'
    const want = Buffer.from(crypto.createHmac('sha256', key).update(nonce).digest('hex')), got = Buffer.from(j.proof)
    return want.length === got.length && crypto.timingSafeEqual(want, got) ? 'yes' : 'stranger'
  } catch { return 'down' }
}

/** How long ago `at` was. A time in the future means the clock was set back since: then it is stale, not fresh for hours. */
export const age = (at: number): number => { const a = Date.now() - at; return a < 0 ? Infinity : a }

/** The addresses a link may use, in try order. One made over https never moves to plain http, whatever the other server advertises. */
export function allowedRoutes(paired: string, urls: readonly (string | undefined)[], ok: (u: string) => boolean): string[] {
  const tls = paired.startsWith('https:')
  return [...new Set(urls)].filter((u): u is string => !!u && ok(u) && (!tls || u.startsWith('https:')))
}
