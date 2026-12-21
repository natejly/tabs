import { ipcMain, webContents, type Session } from 'electron'
import { CertTrust } from './certTrust'
import { noteCert } from './certInfo'

/**
 * Chrome's certificate interstitial "Proceed (unsafe)". Not a 'certificate-error' listener (electron#55799, certErrorGuard.test.ts): the session's
 * certificate verify procedure answers instead, which Electron documents for exactly this and which runs without that event. A Proceed trusts one
 * thing: this host, on the port the owner was looking at, with the certificate they were shown and the error it had (CertTrust). Owner sessions only,
 * in memory, so it ends when the app quits. Bot sessions never get the procedure: they stay on the default denial.
 * Unverified live: needs a self-signed host (https://self-signed.badssl.com) in a real run.
 */
const allowed = new WeakMap<Session, CertTrust>()
const hostPort = (url: string): { host: string; port: number } | null => { try { const u = new URL(url); return u.protocol === 'https:' ? { host: u.hostname.toLowerCase(), port: Number(u.port || 443) } : null } catch { return null } }

export function installCertProceed(ses: Session): void {
  const trust = new CertTrust()
  allowed.set(ses, trust)
  ses.setCertificateVerifyProc((req, cb) => {
    const host = req.hostname.toLowerCase(), error = String(req.verificationResult)
    noteCert(ses, req.hostname, req.certificate?.data, req.verificationResult)
    if (error === 'net::OK') return cb(-3) // Chromium's own verdict
    const fp = req.certificate?.fingerprint ?? ''
    if (fp && trust.trusts(host, fp, error)) return cb(0)
    trust.failed(host, fp, error)
    cb(-3)
  })
}
/** Every owner-session request tells the trust which port it is about to connect to. */
export function certRequest(ses: Session, url: string): void { const t = allowed.get(ses), hp = hostPort(url); if (t && hp) t.request(hp.host, hp.port) }
/** The owner cleared this site's data: forget its certificate exceptions. */
export function certForget(ses: Session, origin: string): void { const hp = hostPort(origin); if (hp) allowed.get(ses)?.forget(hp.host) }

export function installCertIpc(): void {
  ipcMain.handle('web:cert-proceed', (e, guestId: unknown, url: unknown): boolean => {
    const tab = Number.isInteger(guestId) ? webContents.fromId(guestId as number) : undefined
    const trust = tab && !tab.isDestroyed() ? allowed.get(tab.session) : undefined
    const hp = typeof url === 'string' ? hostPort(url) : null
    if (!tab || !trust || tab.hostWebContents !== e.sender || !hp) return false
    return trust.proceed(hp.host, hp.port)
  })
}
