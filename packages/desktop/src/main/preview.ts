import { app, session, type Session } from 'electron'
import { guardAttach, isAppRequest } from './previewGuard'
import { isPreviewNav } from '../shared/previewUrl'
import { openExternalSafe } from './window'
import { isWebPartition } from './webGuard'
import { isWebSession } from './web'

/**
 * Hardening for the Preview <webview> (renderer/components/Preview.tsx). The page is untrusted dev-server content:
 * no preload or node, sandboxed, its own cookie-less in-memory partition, every permission and download refused,
 * navigation off loopback goes to the default browser, and it cannot call the Boathouse server.
 */
export function installPreviewGuard(appUrls: () => string[]): void {
  const locked = new WeakSet<Session>()
  const lock = (ses: Session) => {
    if (locked.has(ses)) return
    locked.add(ses)
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e) => e.preventDefault()) // blocked, not routed to a confirm: nothing a dev page serves should land on disk unasked
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: isAppRequest(d.url, appUrls()) }))
  }
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (isWebPartition(params.partition)) return // the Browser tab has its own guard (main/web.ts)
      if (!guardAttach(prefs as unknown as Record<string, unknown>, params)) return e.preventDefault()
      lock(session.fromPartition(params.partition!))
    })
    if (wc.getType() !== 'webview' || isWebSession(wc.session)) return
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    wc.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' } })
    const nav = (e: { preventDefault(): void }, url: string) => { if (!isPreviewNav(url)) { e.preventDefault(); openExternalSafe(url) } }
    wc.on('will-navigate', nav)
    wc.on('will-redirect', nav)
  })
}
