import { ipcMain, webContents, type Session } from 'electron'
import { noteCert } from './certInfo'

/**
 * Chrome's certificate interstitial "Proceed (unsafe)". Not a 'certificate-error' listener (electron#55799, certErrorGuard.test.ts): the session's
 * certificate verify procedure answers instead, which Electron documents for exactly this and which runs without that event. A host is trusted
 * only after the owner chose Proceed for it, only in that session, and only until the app quits. Bot sessions never get the procedure: they stay on the default denial.
 * Unverified live: needs a self-signed host (https://self-signed.badssl.com) in a real run.
 */
const allowed = new WeakMap<Session, Set<string>>()

export function installCertProceed(ses: Session): void {
  const hosts = new Set<string>()
  allowed.set(ses, hosts)
  ses.setCertificateVerifyProc((req, cb) => { noteCert(ses, req.hostname, req.certificate?.data, req.verificationResult); cb(hosts.has(req.hostname.toLowerCase()) ? 0 : -3) }) // 0 = trust, -3 = Chromium's own verdict
}

export function installCertIpc(): void {
  ipcMain.handle('web:cert-proceed', (e, guestId: unknown, url: unknown): boolean => {
    const tab = Number.isInteger(guestId) ? webContents.fromId(guestId as number) : undefined
    const hosts = tab && !tab.isDestroyed() ? allowed.get(tab.session) : undefined
    if (!tab || !hosts || tab.hostWebContents !== e.sender || typeof url !== 'string') return false
    try { const u = new URL(url); if (u.protocol !== 'https:') return false; hosts.add(u.hostname.toLowerCase()) } catch { return false }
    return true
  })
}
