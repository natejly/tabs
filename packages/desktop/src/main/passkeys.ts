import { app, type Session } from 'electron'
import { DENY_WEBAUTHN, webauthnAllowed } from './passkeysScope'

export function installPasskeys(): void {
  if (process.platform !== 'darwin') return
  app.on('session-created', (ses: Session) => {
    if (webauthnAllowed(ses.storagePath)) return
    // ponytail: one onHeadersReceived per session; defaultSession's own (window.ts) replaces this, which is fine, it only loads app pages
    ses.webRequest.onHeadersReceived((d, cb) => cb({ responseHeaders: { ...d.responseHeaders, ...DENY_WEBAUTHN } }))
  })
  app.configureWebAuthn({ platformPasskeys: true })
}
