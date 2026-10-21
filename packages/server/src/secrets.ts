import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** AES-256-GCM with a random key kept at <dataRoot>/secrets.key (0600). Output: base64(iv | tag | ciphertext). */
export function secrets(dataRoot: string): { encrypt(text: string): string; decrypt(enc: string): string } {
  const f = path.join(dataRoot, 'secrets.key')
  let key: Buffer
  try {
    key = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex')
    if (key.length !== 32) throw new Error('bad key')
  } catch {
    key = crypto.randomBytes(32)
    fs.writeFileSync(f, key.toString('hex'), { mode: 0o600 })
    fs.chmodSync(f, 0o600)
  }
  return {
    encrypt(text) {
      const iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv('aes-256-gcm', key, iv)
      const ct = Buffer.concat([c.update(text, 'utf8'), c.final()])
      return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
    },
    decrypt(enc) {
      const b = Buffer.from(enc, 'base64')
      const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
      d.setAuthTag(b.subarray(12, 28))
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
    },
  }
}
