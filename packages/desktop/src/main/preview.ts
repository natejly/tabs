import { app, session, type Session } from 'electron'
import { agentPreviews, armIfAgent, BLINK_SETTINGS, guardAttach, navVerdict, previewEnv, requestCancelled } from './previewGuard'
import { openExternalSafe } from './window'
import { agentPartition } from '../shared/previewUrl'
import { isWebPartition } from './webGuard'
import { agentPreviewSessions, isWebSession } from './web'
import { isDlSession } from './downloads'
import { DL_PARTITION } from '../shared/downloads'
import { HTML_PARTITION } from '../shared/htmlPage'
import { isHtmlSession } from './htmlPages'

/**
 * Hardening for the Preview <webview> (renderer/components/Preview.tsx). The page is untrusted dev-server content:
 * no preload or node, sandboxed, its own cookie-less in-memory partition, every permission and download refused,
 * navigation off loopback goes to the default browser, and it cannot call the Boathouse server.
 * A preview a Bot opened lives in its own partition (agentPartition), always strict and on a dead proxy (previewGuard.ts): off-loopback navigation and redirects are CANCELLED (never handed to the
 * default browser), window.open is denied, and every request, including subresources, fetch, XHR and WebSocket, goes only to a host:port the owner approved for the Bot. The owner's Preview partitions are not touched by that.
 */
/** Before the app is ready (a command-line switch is read when the renderers start): no DNS prefetch hints from any page. See BLINK_SETTINGS. */
export function disableDnsPrefetch(): void { app.commandLine.appendSwitch('blink-settings', BLINK_SETTINGS) }
export function installPreviewGuard(appUrls: () => string[]): void {
  previewEnv.packaged = app.isPackaged
  agentPreviews.net = (agentId) => session.fromPartition(agentPartition(agentId)) // its dead proxy (previewGuard.ts)
  const locked = new WeakSet<Session>()
  const botOf = new WeakMap<Session, string>() // agent preview session -> its Bot
  const lock = (ses: Session, partition: string) => {
    if (locked.has(ses)) return
    locked.add(ses)
    const bot = armIfAgent(partition) // always strict whoever made the session: dead proxy now, the approved keys join it later
    if (bot) { botOf.set(ses, bot); agentPreviewSessions.add(ses) }
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e) => e.preventDefault()) // blocked, not routed to a confirm: nothing a dev page serves should land on disk unasked
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: requestCancelled(bot, d.url, appUrls()) }))
  }
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (isWebPartition(params.partition) || params.partition === DL_PARTITION || params.partition === HTML_PARTITION) return // the Browser tab has its own guard (main/web.ts), the download viewer (main/downloads.ts) and file pages (main/htmlPages.ts) too
      if (!guardAttach(prefs as unknown as Record<string, unknown>, params)) return e.preventDefault()
      lock(session.fromPartition(params.partition!), params.partition!)
    })
    if (wc.getType() !== 'webview' || isWebSession(wc.session) || isDlSession(wc.session) || isHtmlSession(wc.session)) return
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const botNow = () => botOf.get(wc.session) // read when the event fires, not once here: an agent tab never gets the owner rule because of event order
    wc.setWindowOpenHandler(({ url }) => { if (!botNow()) openExternalSafe(url); return { action: 'deny' } }) // a Bot's page never opens the owner's default browser
    const nav = (e: { preventDefault(): void }, url: string) => {
      const v = navVerdict(botNow(), url) // an agent's page is cancelled, never handed to the default browser
      if (v !== 'allow') e.preventDefault()
      if (v === 'external') openExternalSafe(url)
    }
    wc.on('will-navigate', nav)
    wc.on('will-redirect', nav)
  })
}
