import crypto from 'node:crypto'
import { z } from 'zod'
import { hashFiles } from '../../skills.js'

/**
 * First-party plugin signatures. A package may carry `boathouse-plugin.signature.json`: a signature over the content hash of every
 * other file. Fails closed: anything we cannot positively verify is `invalid`, and the trusted keys live in source only.
 */
export const SIGNATURE = 'boathouse-plugin.signature.json'
export type Alg = 'ED25519' | 'RSA_PKCS1_SHA256'
export interface TrustedKey { id: string; algorithm: Alg; spki: string }

const PINNED: TrustedKey[] = [
  { id: 's_ciBDG2xbMzfWwCtQkEouelBGUkQcc3zQNeYKFmOCw', algorithm: 'ED25519', spki: 'MCowBQYDK2VwAyEAmqVQhjEGmURmZgKrcYuW/c43HYIla38WklcFLp2O7jQ=' },
]
/** Test seam only: tests swap `keys` and restore it. Never read from the data dir, settings or env. */
export const trust = { keys: PINNED }

const sigSchema = z.object({ format: z.literal(1), algorithm: z.enum(['ED25519', 'RSA_PKCS1_SHA256']), key_id: z.string().max(200), sha256: z.string().regex(/^[0-9a-f]{64}$/), signature: z.string().max(4096) }).strict()
export type SigFile = z.infer<typeof sigSchema>
export type SignatureState = { state: 'signed'; keyId: string; file: SigFile } | { state: 'unsigned' } | { state: 'invalid'; reason: string }

/** The package hash: every file except the signature itself, so the signature can sit inside the package and on disk. */
export const contentHash = (files: Iterable<readonly [string, Buffer]>): string => hashFiles([...files].filter(([p]) => p !== SIGNATURE))
const message = (sha256: string): Buffer => Buffer.from(`boathouse-plugin-v1:${sha256}`, 'utf8') // domain separation

export function verifySignature(sig: SigFile, contentSha256: string): { ok: true; keyId: string } | { ok: false; reason: string } {
  try {
    const key = trust.keys.find((k) => k.id === sig.key_id)
    if (!key) return { ok: false, reason: 'signed with a key Boathouse does not trust' }
    if (sig.algorithm !== key.algorithm) return { ok: false, reason: 'the signature uses the wrong algorithm for its key' } // the file never picks the algorithm
    if (sig.sha256 !== contentSha256) return { ok: false, reason: 'the files do not match the signature: the plugin was changed after it was signed' }
    const pub = crypto.createPublicKey({ key: Buffer.from(key.spki, 'base64'), format: 'der', type: 'spki' })
    const good = crypto.verify(key.algorithm === 'ED25519' ? null : 'sha256', message(contentSha256), pub, Buffer.from(sig.signature, 'base64'))
    return good ? { ok: true, keyId: key.id } : { ok: false, reason: 'the signature is not valid' }
  } catch {
    return { ok: false, reason: 'the signature could not be checked' }
  }
}

/** Read the signature (if any) out of in-memory files and verify it against their content hash. */
export function checkSignature(files: Map<string, Buffer>): SignatureState {
  const raw = files.get(SIGNATURE)
  if (!raw) return { state: 'unsigned' }
  try {
    const p = sigSchema.safeParse(JSON.parse(raw.toString('utf8')))
    if (!p.success) return { state: 'invalid', reason: `${SIGNATURE} is not in the expected format` }
    const r = verifySignature(p.data, contentHash(files))
    return r.ok ? { state: 'signed', keyId: r.keyId, file: p.data } : { state: 'invalid', reason: r.reason }
  } catch {
    return { state: 'invalid', reason: `${SIGNATURE} is not valid JSON` }
  }
}

/** Used by scripts/sign-plugin.ts and tests. */
export function signFiles(files: Iterable<readonly [string, Buffer]>, privateKeyPem: string, keyId: string): SigFile {
  const key = crypto.createPrivateKey(privateKeyPem)
  const algorithm: Alg = key.asymmetricKeyType === 'ed25519' ? 'ED25519' : 'RSA_PKCS1_SHA256'
  const sha256 = contentHash(files)
  const signature = crypto.sign(algorithm === 'ED25519' ? null : 'sha256', message(sha256), key).toString('base64')
  return { format: 1, algorithm, key_id: keyId, sha256, signature }
}
