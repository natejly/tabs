import crypto from 'node:crypto'

const TTL_MS = 5 * 60_000
const MAX_WRONG = 3
const LIMIT = 10 // attempts per IP per minute

export type Grant = 'device' | 'owner'
export interface Pending { code: string; url: string; expiresAt: number; grant: Grant; secrets: boolean }
interface Minted { grant: Grant; secrets: boolean; label?: string; /** The owner-grant device whose token minted the code; absent for the real owner token. */ by?: string }

/** In-memory pairing codes (one live code at a time, single use) and a per-IP attempt limiter. Lost on restart, which is fine: codes live 5 minutes. */
export class Pairing {
  private cur?: Pending & { wrong: number; label?: string; by?: string }
  private hits = new Map<string, number[]>()
  constructor(private now: () => number = () => Date.now()) {} // late-bound so tests can move the clock

  /** What the code grants is fixed here and read back only when it is redeemed (`minted`). */
  start(url: string, grant: Grant = 'device', secrets = false, label?: string, by?: string): Pending {
    const digits = grant === 'owner' ? 8 : 6 // full control gets a longer code: 10^8 against 3 tries a code and 10 tries a minute
    const code = String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0')
    this.cur = { code, url, expiresAt: this.now() + TTL_MS, grant, secrets, ...(label ? { label } : {}), ...(by ? { by } : {}), wrong: 0 }
    return { code, url, expiresAt: this.cur.expiresAt, grant, secrets }
  }

  /** The live code's grant. Call after `check` said ok and before `complete` burns it. */
  minted(): Minted | undefined {
    return this.cur && { grant: this.cur.grant, secrets: this.cur.secrets, ...(this.cur.label ? { label: this.cur.label } : {}), ...(this.cur.by ? { by: this.cur.by } : {}) }
  }

  /** Burns the code on success and after 3 wrong guesses. */
  complete(code: string): 'ok' | 'expired' | 'wrong' {
    const r = this.check(code)
    if (r === 'ok') this.cur = undefined
    return r
  }

  /** Same answer and attempt counting as `complete`, but a right code is not spent: lets the caller refuse for another reason first. */
  check(code: string): 'ok' | 'expired' | 'wrong' {
    const c = this.cur
    if (!c) return 'wrong'
    if (this.now() > c.expiresAt) return (this.cur = undefined), 'expired'
    const a = Buffer.from(code), b = Buffer.from(c.code)
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return 'ok'
    if (++c.wrong >= MAX_WRONG) this.cur = undefined
    return 'wrong'
  }

  /** Sliding window; false = over the limit. */
  allow(ip: string): boolean {
    const t = this.now()
    const h = (this.hits.get(ip) ?? []).filter((x) => t - x < 60_000)
    if (h.length >= LIMIT) return this.hits.set(ip, h), false
    this.hits.set(ip, [...h, t])
    return true
  }
}
