// Electron-free half of the passkeys Tabs keeps itself: which site may use which key, the WebAuthn bytes, and the PIN. The Electron half is passkeys.ts.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, scryptSync, sign, timingSafeEqual } from 'node:crypto'
import { isPublicSuffix } from '@boathouse/protocol'
import type { PasskeyAnswer, PasskeyCreateReq, PasskeyGetReq } from '../shared/passkeyPage'

export interface Passkey { id: string; rpId: string; rpName: string; userId: string; userName: string; displayName: string; /** PKCS#8, base64. Never leaves main. */ key: string; profile: string; createdAt: number; usedAt?: number }
export interface PasskeyPin { salt: string; hash: string; /** Wrong tries since the last right one. */ wrong: number; lockedUntil?: number }
export interface PasskeyStore { v: 1; keys: Passkey[]; pin?: PasskeyPin }
export const emptyPasskeys = (): PasskeyStore => ({ v: 1, keys: [] })

const b64u = (b: Buffer): string => b.toString('base64url')
const ES256 = -7

/** The host a page may use passkeys on: https, or plain http on this computer's own `localhost`. Never an IP address. */
export function passkeyHost(origin: string): string | null {
  let u: URL
  try { u = new URL(origin) } catch { return null }
  const h = u.hostname
  if (!h || h.startsWith('[') || /^[\d.]+$/.test(h)) return null
  return u.protocol === 'https:' || (u.protocol === 'http:' && (h === 'localhost' || h.endsWith('.localhost'))) ? h : null
}

/** The site a request is for: the page's own host, or a parent domain it names that is not a public suffix (`login.example.com` may use `example.com`, never `com` or `github.io`). Null = refused. */
export function rpIdFor(origin: string, asked?: string): string | null {
  const host = passkeyHost(origin)
  if (!host) return null
  if (asked === undefined || asked === host) return host
  let id: string
  try { const u = new URL(`https://${asked}`); id = u.hostname; if (u.host !== id || u.pathname !== '/' || u.search || u.hash || u.username || u.password || /[/?#@:\\]/.test(asked)) return null } catch { return null }
  if (id === host) return host
  return id.includes('.') && !/^[\d.]+$/.test(id) && host.endsWith(`.${id}`) && !isPublicSuffix(id) ? id : null
}

const B64U = /^[A-Za-z0-9_-]*$/
const bytes = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && B64U.test(v) && v.length <= Math.ceil((max * 4) / 3) && Buffer.from(v, 'base64url').length >= min
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max) : '') // shown in a prompt: no control or direction characters
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every((x) => bytes(x, 1, 1023))
const uv = (v: unknown): string => (v === 'required' || v === 'discouraged' ? v : 'preferred')

/** A page's request, checked field by field (a page can call the bridge with anything). Null = not a request we can serve. */
export function readCreate(r: unknown): PasskeyCreateReq | null {
  const q = r as PasskeyCreateReq | null
  if (!q || typeof q !== 'object' || !bytes(q.userId, 1, 64) || !bytes(q.challenge, 16, 1024) || !ids(q.exclude) || !Array.isArray(q.algs) || (q.rpId !== undefined && typeof q.rpId !== 'string')) return null
  return { ...(q.rpId !== undefined ? { rpId: q.rpId.slice(0, 253) } : {}), rpName: text(q.rpName, 100), userId: q.userId, userName: text(q.userName, 100), displayName: text(q.displayName, 100), challenge: q.challenge, algs: q.algs.slice(0, 50).filter((n) => Number.isInteger(n)), exclude: q.exclude, ...(typeof q.attachment === 'string' ? { attachment: q.attachment } : {}), uv: uv(q.uv), credProps: q.credProps === true }
}
export function readGet(r: unknown): PasskeyGetReq | null {
  const q = r as PasskeyGetReq | null
  if (!q || typeof q !== 'object' || !bytes(q.challenge, 16, 1024) || !ids(q.allow) || (q.rpId !== undefined && typeof q.rpId !== 'string')) return null
  return { ...(q.rpId !== undefined ? { rpId: q.rpId.slice(0, 253) } : {}), challenge: q.challenge, allow: q.allow, uv: uv(q.uv) }
}
/** Tabs makes ES256 keys that stay on this computer. A site that wants a separate device, or another kind of key only, is left to the browser. */
export const canCreate = (r: PasskeyCreateReq): boolean => r.attachment !== 'cross-platform' && (!r.algs.length || r.algs.includes(ES256))

/** The keys a sign-in may choose from: this profile's, for exactly this site, narrowed to the ones the site named. Newest use first. */
export function matching(keys: Passkey[], rpId: string, profile: string, allow: string[]): Passkey[] {
  return keys.filter((k) => k.rpId === rpId && k.profile === profile && (!allow.length || allow.includes(k.id))).sort((a, b) => (b.usedAt ?? b.createdAt) - (a.usedAt ?? a.createdAt))
}

// ---- the bytes (WebAuthn Level 3, sections 5.8.1, 6.1, 6.5; CBOR as RFC 8949 shortest form) ----
type Cbor = number | string | Buffer | [Cbor, Cbor][]
const head = (major: number, n: number): Buffer => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]))
function cbor(v: Cbor): Buffer {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]) }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v])
  return Buffer.concat([head(5, v.length), ...v.flatMap(([k, x]) => [cbor(k), cbor(x)])])
}
const UP = 0x01, UV = 0x04, AT = 0x40
const sha = (b: Buffer | string): Buffer => createHash('sha256').update(b).digest()
/** Site hash, flags, a counter that stays 0 (a site then skips clone checks), then the new key when there is one. */
const authData = (rpId: string, verified: boolean, cred?: { id: Buffer; cose: Buffer }): Buffer => {
  const len = Buffer.alloc(2)
  if (cred) len.writeUInt16BE(cred.id.length)
  return Buffer.concat([sha(rpId), Buffer.from([UP | (verified ? UV : 0) | (cred ? AT : 0)]), Buffer.alloc(4), ...(cred ? [Buffer.alloc(16), len, cred.id, cred.cose] : [])])
}
const clientData = (type: 'webauthn.create' | 'webauthn.get', challenge: string, origin: string): Buffer => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8')

/** A new key for a site and its answer to the page. */
export function createPasskey(r: PasskeyCreateReq, o: { origin: string; rpId: string; profile: string; verified: boolean; now: number }): { key: Passkey; answer: PasskeyAnswer } {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = pair.publicKey.export({ format: 'jwk' })
  const id = randomBytes(32)
  const cose = cbor([[1, 2], [3, ES256], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]])
  const ad = authData(o.rpId, o.verified, { id, cose })
  return {
    key: { id: b64u(id), rpId: o.rpId, rpName: r.rpName, userId: r.userId, userName: r.userName, displayName: r.displayName, key: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), profile: o.profile, createdAt: o.now },
    answer: {
      t: 'created', id: b64u(id), clientData: b64u(clientData('webauthn.create', r.challenge, o.origin)), authData: b64u(ad), attestation: b64u(cbor([['fmt', 'none'], ['attStmt', []], ['authData', ad]])),
      publicKey: b64u(pair.publicKey.export({ format: 'der', type: 'spki' })), alg: ES256, credProps: r.credProps,
    },
  }
}
/** One sign-in with a stored key. */
export function signIn(k: Passkey, r: PasskeyGetReq, o: { origin: string; verified: boolean }): PasskeyAnswer {
  const ad = authData(k.rpId, o.verified), cd = clientData('webauthn.get', r.challenge, o.origin)
  const signature = sign('sha256', Buffer.concat([ad, sha(cd)]), createPrivateKey({ key: Buffer.from(k.key, 'base64'), format: 'der', type: 'pkcs8' }))
  return { t: 'signed', id: k.id, clientData: b64u(cd), authData: b64u(ad), signature: b64u(signature), userHandle: k.userId }
}
/** The public half of a stored key (tests, and a check that a stored key still opens). */
export const publicOf = (k: Passkey) => createPublicKey(createPrivateKey({ key: Buffer.from(k.key, 'base64'), format: 'der', type: 'pkcs8' }))

/** A site has one key per account: a new one replaces the old. */
export const addPasskey = (keys: Passkey[], k: Passkey): Passkey[] => [...keys.filter((x) => !(x.rpId === k.rpId && x.userId === k.userId && x.profile === k.profile)), k]

// ---- the PIN (where there is no Touch ID) ----
export const PIN_MIN = 6
const TRIES = 5
const LOCK_MS = 5 * 60_000
export const pinProblem = (pin: unknown): string | null => (typeof pin !== 'string' || pin.length < PIN_MIN ? `Use at least ${PIN_MIN} characters.` : pin.length > 128 ? 'Use at most 128 characters.' : /^(.)\1*$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin) ? 'Pick something harder to guess.' : null)
const hashPin = (pin: string, salt: string): Buffer => scryptSync(pin.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
export const newPin = (pin: string): PasskeyPin => { const salt = randomBytes(16).toString('base64'); return { salt, hash: hashPin(pin, salt).toString('base64'), wrong: 0 } }
/** Checks a PIN and says what to store next. Five wrong tries in a row lock it for five minutes. */
export function checkPin(p: PasskeyPin, pin: unknown, now: number): { ok: boolean; pin: PasskeyPin; error?: string } {
  if (p.lockedUntil && p.lockedUntil > now) return { ok: false, pin: p, error: `Too many wrong tries. Try again in ${Math.ceil((p.lockedUntil - now) / 60_000)} min.` }
  const ok = typeof pin === 'string' && pin.length <= 128 && timingSafeEqual(hashPin(pin, p.salt), Buffer.from(p.hash, 'base64'))
  if (ok) return { ok, pin: { salt: p.salt, hash: p.hash, wrong: 0 } }
  const wrong = p.wrong + 1
  return wrong >= TRIES ? { ok, pin: { salt: p.salt, hash: p.hash, wrong: 0, lockedUntil: now + LOCK_MS }, error: 'Too many wrong tries. Try again in 5 min.' } : { ok, pin: { salt: p.salt, hash: p.hash, wrong }, error: 'That PIN is not right.' }
}
