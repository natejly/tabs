import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const PREFIX = 'v1:'

/** The AES-256 key in `<dataRoot>/secrets.key` (32 random bytes, 0600), created on first use. A damaged file is refused, never replaced (that would orphan every stored secret). */
function key(dataRoot: string): Buffer {
  const f = path.join(dataRoot, 'secrets.key')
  if (!fs.existsSync(f)) {
    try { fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  }
  const k = fs.readFileSync(f)
  if (k.length !== 32) throw new Error('secrets.key is damaged (expected 32 bytes); restore it from a backup')
  return k
}

/** AES-256-GCM: `v1:` + base64(iv | tag | ciphertext). */
export function seal(dataRoot: string, plain: string): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key(dataRoot), iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
}

export function open(dataRoot: string, sealed: string): string {
  if (!sealed.startsWith(PREFIX)) throw new Error('not a sealed secret')
  const b = Buffer.from(sealed.slice(PREFIX.length), 'base64')
  if (b.length < 28) throw new Error('not a sealed secret')
  const d = crypto.createDecipheriv('aes-256-gcm', key(dataRoot), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}
