import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Built-in default Google OAuth client (installed/desktop app: Google does not treat this secret as confidential).
 * Obfuscation, not secrecy: AES-256-GCM under a key derived from SALT + clientId. Rewritten by scripts/embed-google-client.ts.
 */
export interface Blob { v: 1; clientId: string; iv: string; tag: string; data: string }
const SALT = 'boathouse/google-builtin-client/v1'
const key = (clientId: string): Buffer => Buffer.from(hkdfSync('sha256', clientId, SALT, 'aes-256-gcm', 32))

export const encryptClient = (clientId: string, secret: string): Blob => {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(clientId), iv)
  const data = Buffer.concat([c.update(secret, 'utf8'), c.final()])
  return { v: 1, clientId, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }
}

export const decryptClient = (b: Blob): { id: string; secret: string } | undefined => {
  if (b.v !== 1 || !b.clientId || !b.iv || !b.tag || !b.data) return undefined
  try {
    const d = createDecipheriv('aes-256-gcm', key(b.clientId), Buffer.from(b.iv, 'base64'))
    d.setAuthTag(Buffer.from(b.tag, 'base64'))
    return { id: b.clientId, secret: Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8') }
  } catch { return undefined }
}

// EMBEDDED-BLOB-START
export const BLOB: Blob = {v:1,clientId:'673462381726-furo7jkilnc5t25bgluq8s9lm8om1lra.apps.googleusercontent.com',iv:'Vuv7yuw00ojwDKx9',tag:'Kqw81bqrMmtAQEwvMiPQ8A==',data:'0C9G4S5w772xg8HQcw70TWQy2fPLtfiPHRAhytibxWWcSTE='}
// EMBEDDED-BLOB-END

/** `get` is a seam so tests can stand in for an embedded client. */
export const builtin = { get: (): { id: string; secret: string } | undefined => decryptClient(BLOB) }
export const builtinClient = (): { id: string; secret: string } | undefined => builtin.get()
