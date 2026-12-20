// What a certificate "Proceed" trusts (see certProceed.ts). Electron-free: tests load it directly.
const SEEN_MS = 5 * 60_000 // a Proceed answers a failure the tab showed a moment ago
const PORT_MS = 30_000 // the connection being verified belongs to a request for that port made just now

export class CertTrust {
  private seen = new Map<string, { fp: string; error: string; at: number }>() // host -> the last failed verification
  private ok = new Map<string, number>() // host \n fingerprint \n error -> the port Proceed was chosen on
  private ports = new Map<string, Map<number, number>>() // host -> port -> last request made to it
  private key = (host: string, fp: string, error: string): string => `${host}\n${fp}\n${error}`
  /** A request goes out to host:port (the verify procedure is not told the port, so it is remembered from here). */
  request(host: string, port: number, now = Date.now()): void { const m = this.ports.get(host) ?? this.ports.set(host, new Map()).get(host)!; m.set(port, now); if (m.size > 20) m.delete(m.keys().next().value!) }
  /** A verification failed and was not trusted. */
  failed(host: string, fp: string, error: string, now = Date.now()): void { this.seen.set(host, { fp, error, at: now }); if (this.seen.size > 200) this.seen.delete(this.seen.keys().next().value!) }
  /** The owner chose Proceed for host:port: only a certificate and error that really failed for that host a moment ago are trusted. */
  proceed(host: string, port: number, now = Date.now()): boolean {
    const s = this.seen.get(host)
    if (!s || now - s.at > SEEN_MS) return false
    this.ok.set(this.key(host, s.fp, s.error), port)
    return true
  }
  /** Whether this verification (host, certificate, error) was the one the owner proceeded past, on a connection for the port they chose. */
  trusts(host: string, fp: string, error: string, now = Date.now()): boolean {
    const port = this.ok.get(this.key(host, fp, error))
    const at = port === undefined ? undefined : this.ports.get(host)?.get(port)
    return at !== undefined && now - at <= PORT_MS
  }
  /** Site data cleared for a host: its exceptions go too. */
  forget(host: string): void { for (const k of [...this.ok.keys()]) if (k.startsWith(`${host}\n`)) this.ok.delete(k); this.seen.delete(host) }
}

