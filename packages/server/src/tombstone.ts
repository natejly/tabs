import crypto from 'node:crypto'

/**
 * Deleted records kept in memory, server-side, for a short Undo. The client gets only a one-time token and never supplies the payload,
 * so Undo restores the row exactly as it was (source, trust flags, creator) and cannot launder a Bot's words into the owner's.
 * ponytail: in-memory, lost on restart (Undo is a 10 s toast); persist if Undo ever outlives the toast.
 */
export class Tombstones<T> {
  private rows = new Map<string, { v: T; exp: number }>()
  constructor(private ttlMs = 5 * 60_000, private max = 200) {}
  put(v: T): string {
    const now = Date.now()
    for (const [k, r] of this.rows) if (r.exp <= now) this.rows.delete(k)
    if (this.rows.size >= this.max) this.rows.delete(this.rows.keys().next().value!)
    const token = crypto.randomBytes(18).toString('base64url')
    this.rows.set(token, { v, exp: now + this.ttlMs })
    return token
  }
  /** One use: the token is gone after this call. */
  take(token: unknown): T | undefined {
    if (typeof token !== 'string') return undefined
    const r = this.rows.get(token)
    this.rows.delete(token)
    return r && r.exp > Date.now() ? r.v : undefined
  }
}
