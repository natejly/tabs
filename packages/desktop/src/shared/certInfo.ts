import { X509Certificate } from 'node:crypto'

export type CertInfo = { issuer: string; subject: string; validFrom: string; validTo: string; sha256: string }

/** Pure: the PEM of a certificate to the fields we show. Null for anything that does not parse. */
export function certInfoOf(pem: unknown): CertInfo | null {
  if (typeof pem !== 'string' || pem.length > 20000) return null
  try {
    const c = new X509Certificate(pem)
    return { issuer: c.issuer.replace(/\n/g, ', '), subject: c.subject.replace(/\n/g, ', '), validFrom: new Date(c.validFrom).toISOString(), validTo: new Date(c.validTo).toISOString(), sha256: c.fingerprint256 }
  } catch { return null }
}

