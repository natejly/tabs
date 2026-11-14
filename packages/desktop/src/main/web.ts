import { app, session, type Session, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isAppRequest } from './previewGuard'
import { cookiesForSite, downloadName, guardWebAttach, isWebPartition, jarDetails, webPermission, webPopup } from './webGuard'
import { isWebNav, isWebUrl, siteOfUrl, WEB_PARTITION } from '../shared/webUrl'
import { serverToken, serverUrl } from './server'
import type { ChromeCookie } from '@boathouse/protocol'
import { visited, visitTitle } from './chromeOwner'

/**
 * Hardening for the Browser tab <webview> (renderer/components/WebTab.tsx). The page is untrusted internet content: no preload or node, sandboxed,
 * its own persistent partition, every permission refused, popups become new Browser tabs (never Electron windows), non-web addresses refused,
 * downloads go to ~/Downloads and are never opened, certificate errors never proceed, and it cannot call the Boathouse server.
 */
const webSession = (): Session => session.fromPartition(WEB_PARTITION)
export const isWebSession = (s: Session): boolean => s === webSession()

/** Keys the page would swallow (⌘T, ⌘W, ⌘L, ⌘R, ⌘F...) go to the app window as keydowns instead, so the tab strip and the toolbar keep working while the page has focus. */
const FORWARD = /^(t|n|w|l|r|f|k|,|\.|\[|\]|\\|[1-9])$/i

export function installWebGuard(appUrls: () => string[]): void {
  let locked = false
  const lock = (ses: Session) => {
    if (locked) return
    locked = true
    ses.setPermissionRequestHandler((_wc, p, cb) => cb(webPermission(p)))
    ses.setPermissionCheckHandler((_wc, p) => webPermission(p))
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: isAppRequest(d.url, appUrls()) }))
    ses.on('will-download', (_e, item, wc) => {
      const host = wc?.hostWebContents
      if (!isWebUrl(item.getURL()) && !/^blob:https?:/i.test(item.getURL())) return item.cancel()
      const dir = app.getPath('downloads')
      const name = downloadName(item.getFilename(), (n) => existsSync(join(dir, n)))
      item.setSavePath(join(dir, name))
      item.once('done', (_ev, state) => { if (host && !host.isDestroyed()) host.send('web:download', { name, ok: state === 'completed' }) }) // never opened
    })
  }
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (!isWebPartition(params.partition)) return // the Preview guard handles its own
      if (!guardWebAttach(prefs as unknown as Record<string, unknown>, params)) return e.preventDefault()
      lock(webSession())
    })
    if (wc.getType() !== 'webview' || !isWebSession(wc.session)) return
    wc.setWebRTCIPHandlingPolicy('default_public_interface_only')
    wc.setWindowOpenHandler(({ url }) => {
      const p = webPopup(url)
      if (p.open && wc.hostWebContents && !wc.hostWebContents.isDestroyed()) wc.hostWebContents.send('web:open', { guestId: wc.id, url: p.url })
      return { action: 'deny' }
    })
    const nav = (e: { preventDefault(): void }, url: string) => { if (!isWebNav(url)) e.preventDefault() }
    // the owner's own visits feed address-bar autocomplete (main only; never leaves this Mac)
    wc.on('did-navigate', (_e, url) => visited(url, wc.getTitle()))
    wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) visited(url, wc.getTitle()) })
    wc.on('page-title-updated', (_e, title) => visitTitle(wc.getURL(), title))
    wc.on('will-navigate', nav)
    wc.on('will-redirect', nav)
    wc.on('certificate-error', (e, _url, _err, _cert, cb) => { e.preventDefault(); cb(false) })
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown' || !(process.platform === 'darwin' ? input.meta : input.control) || input.alt || !FORWARD.test(input.key)) return
      const host: WebContents | null = wc.hostWebContents
      if (!host || host.isDestroyed()) return
      e.preventDefault()
      host.send('web:key', { key: input.key, code: input.code, shift: input.shift, meta: input.meta, control: input.control })
    })
  })
}

// ---- "Hand to <Bot>" with the login, and "Take back" ----
const post = async (path: string, body: unknown): Promise<{ ok: boolean; json: any }> => {
  const r = await fetch(`${serverUrl()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  return { ok: r.ok, json: await r.json().catch(() => null) }
}

/** This page's site cookies (the site and its subdomains, nothing else from the jar) go to the server, which keeps them sealed and loads them into the Bot's browser. The renderer never sees a value. */
export async function webShare(agentId: string, url: string): Promise<{ ok: true; site: string; shared: number } | { ok: false; error: string }> {
  const site = siteOfUrl(url)
  if (!site) return { ok: false, error: 'This page has no site to share a login for.' }
  const jar = cookiesForSite(await webSession().cookies.get({}), site)
  try {
    const r = await post('/api/chromeimport/web-share', { agentId, site, cookies: jar })
    return r.ok ? { ok: true, site, shared: Number(r.json?.shared) || 0 } : { ok: false, error: String(r.json?.error ?? 'The login was not shared.') }
  } catch { return { ok: false, error: 'The login was not shared.' } } finally { for (const c of jar) c.value = '' }
}

/** The Bot browser's current cookies for the shared site come back into the tab session: that site only, never anything else. */
export async function webTake(agentId: string, url: string): Promise<number> {
  const site = siteOfUrl(url)
  if (!site) return 0
  const r = await post('/api/chromeimport/web-take', { agentId, site }).catch(() => null)
  const got: ChromeCookie[] = r?.ok && Array.isArray(r.json?.cookies) ? r.json.cookies : []
  let n = 0
  for (const c of got) {
    const d = jarDetails(c, site)
    if (d) { try { await webSession().cookies.set(d); n++ } catch { /* a cookie the jar refuses is skipped */ } }
    c.value = ''
  }
  return n
}
