import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
// Node-only (a subpath export, never the renderer-facing index): Chrome's macOS value encryption, shared by the daemon (a Bot's import) and desktop main (the owner's own import).

/** Chrome's cookie encryption on macOS: PBKDF2-SHA1 of the Keychain password, AES-128-CBC with a 16-space IV, `v10` prefix. */
export const deriveKey = (password: string): Buffer => pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')

/** The plaintext, or undefined when it cannot be read (v11/unknown prefix, bad padding, host hash mismatch). `dbVersion` >= 24 is a cookie db that prefixes the value with sha256(host); pass 0 for passwords. */
export function decryptValue(key: Buffer, enc: Buffer, hostKey: string, dbVersion: number): string | undefined {
  if (enc.length < 3 + 16 || enc.subarray(0, 3).toString('latin1') !== 'v10') return undefined
  try {
    const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
    let plain = Buffer.concat([d.update(enc.subarray(3)), d.final()])
    if (dbVersion >= 24) {
      if (plain.length < 32 || !plain.subarray(0, 32).equals(createHash('sha256').update(hostKey).digest())) return undefined
      plain = plain.subarray(32)
    }
    return plain.toString('utf8')
  } catch { return undefined }
}

/** Seconds between 1601-01-01 (Chrome's epoch) and 1970-01-01. */
export const WIN_EPOCH_S = 11_644_473_600
/** The profile folders Chrome names (`Default`, `Profile 3`). Anything else is refused before a path is built from it. */
export const PROFILE_RE = /^(Default|Profile \d{1,3})$/
