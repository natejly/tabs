import { ipcMain, webContents, type Session } from 'electron'
import { certInfoOf, type CertInfo } from '../shared/certInfo'

/**
 * Display-only details of the certificate the interstitial refused (issuer, validity dates, SHA-256 fingerprint), as Chrome shows them.
 * The verify procedure in certProceed.ts calls `noteCert` for every check; nothing here decides trust.
 */
const seen = new WeakMap<Session, Map<string, CertInfo>>()
const MAX_HOSTS = 50

export function noteCert(ses: Session, host: string, pem: unknown, verdict: string): void {
  if (verdict === 'net::OK') { seen.get(ses)?.delete(host.toLowerCase()); return } // the site's certificate is fine now
  const info = certInfoOf(pem)
  if (!info) return
  let m = seen.get(ses)
  if (!m) seen.set(ses, (m = new Map()))
  m.delete(host.toLowerCase())
  m.set(host.toLowerCase(), info)
  if (m.size > MAX_HOSTS) m.delete(m.keys().next().value as string)
}

export function installCertInfoIpc(): void {
  ipcMain.handle('web:cert-info', (e, guestId: unknown, url: unknown): CertInfo | null => {
    const tab = Number.isInteger(guestId) ? webContents.fromId(guestId as number) : undefined
    if (!tab || tab.isDestroyed() || tab.hostWebContents !== e.sender || typeof url !== 'string') return null
    try { const u = new URL(url); return u.protocol === 'https:' ? seen.get(tab.session)?.get(u.hostname.toLowerCase()) ?? null : null } catch { return null }
  })
}
