import crypto from 'node:crypto'
import type { PairScope } from '@tabs/protocol'

const TTL_MS = 5 * 60_000
const MAX_WRONG = 3
const REPLAY_MS = 2 * 60_000
const SOURCE_WRONG = 3 // wrong guesses one source gets before it is locked out; the code itself survives
const ASK_GAP_MS = 10_000 // between command-line pairing requests
const LIMIT = 10 // attempts per IP per minute

export type Grant = 'device' | 'owner'
export interface Pending { code: string; url: string; expiresAt: number; grant: Grant; secrets: boolean }
interface Minted { phone?: boolean; relay?: boolean; grant: Grant; secrets: boolean; scope?: PairScope; label?: string; /** The owner-grant device whose token minted the code; absent for the real owner token. */ by?: string }

/** In-memory pairing codes (one live code at a time, single use) and a per-IP attempt limiter. Lost on restart, which is fine: codes live 5 minutes. */
export class Pairing {
  private cur?: Pending & { wrong: number; label?: string; by?: string; scope?: PairScope; /** Set while the owner has not approved a code the `tabs` command minted: it redeems as a wrong code until then. */ requestId?: string; /** Three digits, unrelated to the code, shown in the command's output and the app's dialog so the owner can tell their own request from a Bot's. */ tag?: string; approved: boolean; phone?: boolean; relay?: boolean; /** Every name of the computer the app gave it to by itself; absent when a person was shown it. */ to?: string[] }
  private done = new Map<string, { key: string; result: unknown; until: number }>() // in memory only: the result holds a token
  private lastDeny = 0
  private hits = new Map<string, number[]>()
  private wrongBy = new Map<string, number>()
  constructor(private now: () => number = () => Date.now()) {} // late-bound so tests can move the clock

  /** What the code grants is fixed here and read back only when it is redeemed (`minted`). */
  start(url: string, grant: Grant = 'device', secrets = false, label?: string, by?: string, scope?: PairScope, kind: { phone?: boolean; relay?: boolean; to?: string[] } = {}, needsApproval = false): Pending & { requestId?: string } {
    const digits = grant === 'owner' ? 8 : 6 // full control gets a longer code: 10^8 against 3 tries a code and 10 tries a minute
    const code = String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0')
    this.wrongBy.clear()
    this.cur = { code, url, expiresAt: this.now() + TTL_MS, grant, secrets, ...(label ? { label } : {}), ...(by ? { by } : {}), ...(scope ? { scope } : {}), ...(kind.phone ? { phone: true } : {}), ...(kind.relay ? { relay: true } : {}), ...(kind.to ? { to: kind.to } : {}), wrong: 0, approved: !needsApproval, ...(needsApproval ? { requestId: crypto.randomBytes(8).toString('hex'), tag: String(crypto.randomInt(0, 1000)).padStart(3, '0') } : {}) }
    return { code, url, expiresAt: this.cur.expiresAt, grant, secrets, ...(this.cur.requestId ? { requestId: this.cur.requestId, tag: this.cur.tag } : {}) }
  }

  /** Why a command-line code cannot be asked for now, if so: one request waits at a time (a newer one must not replace the one the owner is looking at), and a denied one is not asked again for a few seconds, so the dialog cannot be spammed. */
  refuseAsk(): string | undefined {
    if (this.awaiting()) return 'A pairing request is already waiting for the owner. Approve or deny it in the app (or `tabs pair deny`) first.'
    return this.now() - this.lastDeny < ASK_GAP_MS ? 'That request was just denied. Wait a few seconds before asking again.' : undefined
  }

  /** The code waiting for the owner's yes, if any (never the code itself). */
  awaiting(): { requestId: string; tag: string; grant: Grant; label?: string; expiresAt: number } | undefined {
    const c = this.cur
    return c && !c.approved && c.requestId && c.tag && this.now() <= c.expiresAt ? { requestId: c.requestId, tag: c.tag, grant: c.grant, ...(c.label ? { label: c.label } : {}), expiresAt: c.expiresAt } : undefined
  }

  /** The owner's answer to `awaiting()`. False when that request is gone (a newer code replaced it, it expired, or it was answered). */
  answer(requestId: string, yes: boolean): boolean {
    const c = this.cur
    if (!c || c.approved || c.requestId !== requestId || this.now() > c.expiresAt) return false
    if (yes) c.approved = true
    else (this.cur = undefined, this.lastDeny = this.now())
    return true
  }

  /** The live code's grant. Call after `check` said ok and before `complete` burns it. */
  minted(): Minted | undefined {
    return this.cur && { ...(this.cur.phone ? { phone: true } : {}), ...(this.cur.relay ? { relay: true } : {}), grant: this.cur.grant, secrets: this.cur.secrets, ...(this.cur.scope ? { scope: this.cur.scope } : {}), ...(this.cur.label ? { label: this.cur.label } : {}), ...(this.cur.by ? { by: this.cur.by } : {}) }
  }

  /** The device that started the open code, or that it was made for, is gone, so the code goes too. `names`: the device id and what else it is known by. */
  drop(names: readonly string[]): void { const c = this.cur; if (c && names.some((n) => n === c.by || c.to?.includes(n))) this.cur = undefined }

  /** The live, unexpired code was minted for the SSH relay (mintPairCode). Peeks only: spends and counts nothing. */
  relayLive(): boolean { return !!this.cur?.relay && this.now() <= this.cur.expiresAt }

  /** Burns the code on success and after 3 wrong guesses. */
  complete(code: string, src = ''): 'ok' | 'expired' | 'wrong' {
    const r = this.check(code, src)
    if (r === 'ok') this.cur = undefined
    return r
  }

  /** Same answer and attempt counting as `complete`, but a right code is not spent: lets the caller refuse for another reason first. */
  check(code: string, src = ''): 'ok' | 'expired' | 'wrong' {
    const c = this.cur
    if (!c) return 'wrong'
    if (this.now() > c.expiresAt) return (this.cur = undefined), 'expired'
    if ((this.wrongBy.get(src) ?? 0) >= SOURCE_WRONG) return 'wrong' // this source guessed enough: it cannot burn the code for everyone else
    const a = Buffer.from(code), b = Buffer.from(c.code)
    if (a.length === b.length && crypto.timingSafeEqual(a, b) && c.approved) return 'ok' // a code the owner has not approved is a wrong code to everyone
    this.wrongBy.set(src, (this.wrongBy.get(src) ?? 0) + 1)
    if (++c.wrong >= MAX_WRONG * 10) this.cur = undefined // many sources together still burn it
    return 'wrong'
  }

  private static digest = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
  private static keyOf = (b: { label: string; platform: string; machineId?: string; ip?: string }) => JSON.stringify([b.label, b.platform, b.machineId ?? null, b.ip ?? null]) // the caller's address is part of it: a guessed burned code from elsewhere gets nothing

  /** Remembers a successful redemption for 2 minutes so a retry after a lost response gets the same answer. */
  remember<T>(code: string, body: { label: string; platform: string; machineId?: string; ip?: string }, result: T): void {
    this.purge()
    this.done.set(Pairing.digest(code), { key: Pairing.keyOf(body), result, until: this.now() + REPLAY_MS })
  }

  /** The remembered result for this exact code and request body, if still in the window. */
  replayOf<T = any>(code: string, body: { label: string; platform: string; machineId?: string; ip?: string }): T | undefined { // eslint-disable-line @typescript-eslint/no-explicit-any
    this.purge()
    const e = this.done.get(Pairing.digest(code))
    return e && e.key === Pairing.keyOf(body) ? (e.result as T) : undefined
  }

  private purge(): void {
    const t = this.now()
    for (const [k, e] of this.done) if (e.until <= t) this.done.delete(k)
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
