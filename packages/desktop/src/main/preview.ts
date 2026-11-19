import { app, session, type Session } from 'electron'
import { agentPreviews, guardAttach, isAppRequest } from './previewGuard'
import { isPreviewNav } from '../shared/previewUrl'
import { openExternalSafe } from './window'
import { isWebPartition } from './webGuard'
import { isWebSession } from './web'

/**
 * Hardening for the Preview <webview> (renderer/components/Preview.tsx). The page is untrusted dev-server content:
 * no preload or node, sandboxed, its own cookie-less in-memory partition, every permission and download refused,
 * navigation off loopback goes to the default browser, and it cannot call the Boathouse server.
 * While a Bot has a preview tab open in the partition (agentPreviews), that partition is stricter (and on a dead proxy, see previewGuard.ts): off-loopback navigation and redirects are CANCELLED (never handed to the
 * default browser), window.open is denied, and every request, including subresources, fetch, XHR and WebSocket, goes only to a host:port the owner approved for the Bot.
 */
export function installPreviewGuard(appUrls: () => string[]): void {
  agentPreviews.net = (agentId) => session.fromPartition(`preview-${agentId}`) // its dead proxy and storage clearing (previewGuard.ts)
  const locked = new WeakSet<Session>()
  const botOf = new WeakMap<Session, string>() // preview session -> the Bot whose partition it is (preview-<id>), when it is one
  const lock = (ses: Session, partition: string) => {
    if (locked.has(ses)) return
    locked.add(ses)
    const m = /^preview-([A-Za-z0-9_-]{1,64})$/.exec(partition)
    if (m && m[1] !== 'shared') botOf.set(ses, m[1]!)
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e) => e.preventDefault()) // blocked, not routed to a confirm: nothing a dev page serves should land on disk unasked
    ses.webRequest.onBeforeRequest((d, cb) => { const bot = botOf.get(ses); cb({ cancel: isAppRequest(d.url, appUrls()) || (!!bot && agentPreviews.driven(bot) && !agentPreviews.allows(bot, d.url)) }) })
  }
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (isWebPartition(params.partition)) return // the Browser tab has its own guard (main/web.ts)
      if (!guardAttach(prefs as unknown as Record<string, unknown>, params)) return e.preventDefault()
      lock(session.fromPartition(params.partition!), params.partition!)
    })
    if (wc.getType() !== 'webview' || isWebSession(wc.session)) return
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const driven = (): string | undefined => { const b = botOf.get(wc.session); return b && agentPreviews.driven(b) ? b : undefined }
    wc.setWindowOpenHandler(({ url }) => { if (!driven()) openExternalSafe(url); return { action: 'deny' } }) // a Bot's page never opens the owner's default browser
    const nav = (e: { preventDefault(): void }, url: string) => {
      const bot = driven()
      if (bot) { if (!agentPreviews.allows(bot, url)) e.preventDefault(); return } // cancelled, not handed to the default browser
      if (!isPreviewNav(url)) { e.preventDefault(); openExternalSafe(url) }
    }
    wc.on('will-navigate', nav)
    wc.on('will-redirect', nav)
  })
}
