import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'

/** The Mac's enrolled device key (32 random bytes, base64), kept sealed in `vault_meta`. */
interface Meta { id: 'touchid'; sealed: string }
const meta = (ctx: Ctx) => ctx.store<Meta>('vault_meta')

export const proofFor = (nonce: string, keyB64: string): string => crypto.createHmac('sha256', Buffer.from(keyB64, 'base64')).update(nonce).digest('hex')

export function enrolledKey(ctx: Ctx): string | undefined {
  const m = meta(ctx).get('touchid')
  return m ? open(ctx.cfg.dataRoot, m.sealed) : undefined
}

/** Stores the key once. Same key again is fine; a different key is refused (v1 has no re-enroll). */
export function enroll(ctx: Ctx, keyB64: string): 'new' | 'same' | 'other' {
  if (Buffer.from(keyB64, 'base64').length !== 32) throw new Error('bad key')
  const cur = enrolledKey(ctx)
  if (cur !== undefined) return cur === keyB64 ? 'same' : 'other'
  meta(ctx).put({ id: 'touchid', sealed: seal(ctx.cfg.dataRoot, keyB64) })
  return 'new'
}

/** Constant-time check of a proof against the enrolled key. Not enrolled or malformed: false. */
export function verifyProof(ctx: Ctx, nonce: string, proof: string): boolean {
  const key = enrolledKey(ctx)
  if (!key || !/^[0-9a-f]{64}$/.test(proof)) return false
  return crypto.timingSafeEqual(Buffer.from(proofFor(nonce, key), 'hex'), Buffer.from(proof, 'hex'))
}

/** One-shot challenges for reveal (memory only; a restart voids them). */
const challenges = new Map<string, { secretId: string; exp: number }>()
export function challenge(secretId: string): string {
  const now = Date.now()
  for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k)
  const nonce = crypto.randomBytes(16).toString('hex')
  challenges.set(nonce, { secretId, exp: now + 120_000 })
  return nonce
}
/** Consumes the nonce whether or not the proof passes: a challenge is valid for one try. */
export function redeem(ctx: Ctx, secretId: string, nonce: string, proof: string): boolean {
  const c = challenges.get(nonce)
  challenges.delete(nonce)
  return !!c && c.secretId === secretId && c.exp >= Date.now() && verifyProof(ctx, nonce, proof)
}
