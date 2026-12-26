import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
// Node-only (a subpath export, never the renderer-facing index): Chrome's macOS and Linux value encryption, shared by the daemon (a Bot's import) and desktop main (the owner's own import).

/** Chrome's cookie encryption on macOS: PBKDF2-SHA1 of the Keychain password, AES-128-CBC with a 16-space IV, `v10` prefix. */
export const deriveKey = (password: string, iterations = 1003): Buffer => pbkdf2Sync(password, 'saltysalt', iterations, 16, 'sha1')

/** Linux (Chromium's OSCrypt, one PBKDF2 round): `v10` uses the fixed passphrase it falls back to with no keyring, `v11` the keyring's secret; some builds wrote either with an empty one (crbug.com/1195256). */
export interface LinuxKeys { v10: Buffer; v11?: Buffer; empty: Buffer }
export const linuxCookieKeys = (secret?: string): LinuxKeys => ({ v10: deriveKey('peanuts', 1), empty: deriveKey('', 1), ...(secret ? { v11: deriveKey(secret, 1) } : {}) })
export type CookieKey = Buffer | LinuxKeys

/** The plaintext, or undefined when it cannot be read (unknown prefix, no key for it, bad padding, host hash mismatch). `dbVersion` >= 24 is a cookie db that prefixes the value with sha256(host); pass 0 for passwords. */
export function decryptValue(key: CookieKey, enc: Buffer, hostKey: string, dbVersion: number): string | undefined {
  const prefix = enc.subarray(0, 3).toString('latin1')
  if (enc.length < 3 + 16 || (prefix !== 'v10' && (prefix !== 'v11' || Buffer.isBuffer(key)))) return undefined
  if (Buffer.isBuffer(key)) return decryptWith(key, enc, hostKey, dbVersion)
  const k = prefix === 'v10' ? key.v10 : key.v11
  return k && (decryptWith(k, enc, hostKey, dbVersion) ?? decryptWith(key.empty, enc, hostKey, dbVersion))
}

function decryptWith(key: Buffer, enc: Buffer, hostKey: string, dbVersion: number): string | undefined {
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
