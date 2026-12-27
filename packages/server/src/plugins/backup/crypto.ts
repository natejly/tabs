import crypto from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { fileStore, open as openSecret, seal as sealSecret } from '../../secrets.js'

/** Where the 32-byte repo key lives between runs. The real one is the macOS login keychain; tests inject a Map. */
export interface KeyStore {
  get(account: string): Promise<Buffer | undefined>
  set(account: string, key: Buffer): Promise<void>
}

const SERVICE = 'Tabs Backup'
const NO_SECURITY = 'This computer has no macOS "security" tool, so the backup key cannot be kept in a keychain'

export const keychain: KeyStore = {
  // Only "item not found" (exit 44) means there is no key. Any other failure (locked, denied, malformed item) must reject,
  // or the caller would mint a new key and overwrite one that an existing backup still needs.
  get: (account) => new Promise((resolve, reject) => {
    execFile('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], (err, out) => {
      if (err) return (err as { code?: unknown }).code === 44 ? resolve(undefined) : reject(new Error((err as { code?: unknown }).code === 'ENOENT' ? NO_SECURITY : 'Could not read the backup key from the keychain'))
      const hex = String(out).trim()
      if (/^[0-9a-f]{64}$/.test(hex)) return resolve(Buffer.from(hex, 'hex'))
      reject(new Error('Could not read the backup key from the keychain'))
    })
  }),
  // The command goes in on stdin (`security -i`), so the key never shows up in argv / `ps`.
  set: (account, key) => new Promise((resolve, reject) => {
    if (!/^[\w.-]+$/.test(account)) return reject(new Error('bad keychain account'))
    const p = spawn('security', ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (d) => (err += d))
    // A missing binary fails the spawn *and* the stdin write (EPIPE/ENOENT on the pipe); an unhandled stream 'error' would crash the server.
    p.stdin.on('error', () => {})
    p.on('error', (e) => reject(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? NO_SECURITY : 'Could not save the backup key to the keychain')))
    p.on('close', (code) => (code === 0 && !err.includes('security:') ? resolve() : reject(new Error('Could not save the backup key to the keychain'))))
    p.stdin.end(`add-generic-password -U -s '${SERVICE}' -a '${account}' -w '${key.toString('hex')}'\n`)
  }),
}

/**
 * Non-macOS key store: the key goes through the server's credential store (`credentials/<name>`, 0600) sealed `v1:` under
 * `secrets.key`, so it is never a plain file. Only the passphrase-derived key is cached here; the passphrase is not.
 * A value that will not open (secrets.key replaced) rejects, so the caller never mints a key over one a backup still needs.
 */
export function sealedKeys(dataRoot: string): KeyStore {
  const store = fileStore(dataRoot)
  const name = (account: string) => `backup-key-${account}`
  return {
    async get(account) {
      const sealed = await store.get(name(account))
      if (sealed === undefined) return undefined
      let hex: string
      try { hex = openSecret(dataRoot, sealed) } catch { throw new Error('Could not read the saved backup key (the server secret changed); enter the passphrase again') }
      if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('Could not read the saved backup key; enter the passphrase again')
      return Buffer.from(hex, 'hex')
    },
    async set(account, key) { await store.set(name(account), sealSecret(dataRoot, key.toString('hex'))) },
  }
}

export interface Kdf { n: number; r: number; p: number; salt: string }
export const newKdf = (): Kdf => ({ n: 2 ** 17, r: 8, p: 1, salt: crypto.randomBytes(16).toString('hex') })

export const deriveKey = (passphrase: string, k: Kdf): Buffer =>
  crypto.scryptSync(passphrase.normalize('NFKC'), Buffer.from(k.salt, 'hex'), 32, { N: k.n, r: k.r, p: k.p, maxmem: 256 * k.n * k.r + (1 << 20) })

/** iv(12) | tag(16) | ciphertext */
export function seal(key: Buffer, plain: Buffer): Buffer {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct])
}
export function unseal(key: Buffer, blob: Buffer): Buffer {
  if (blob.length < 28) throw new Error('truncated')
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12))
  d.setAuthTag(blob.subarray(12, 28))
  return Buffer.concat([d.update(blob.subarray(28)), d.final()])
}

export const hmac = (key: Buffer, data: string | Buffer): string => crypto.createHmac('sha256', key).update(data).digest('hex')
export const sha256 = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')
/** Seals what plugins keep outside the data folder a second time: an older Tabs restores that object as an ordinary file, and the file must still be unreadable. */
export const secretsKey = (key: Buffer): Buffer => Buffer.from(hmac(key, 'boathouse-backup-secrets'), 'hex')
export const checkOf = (key: Buffer): string => hmac(key, 'boathouse-backup')
