import { app, net, session, shell, type DownloadItem, type Session, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DownloadPrefs, DownloadRow } from '@boathouse/protocol'
import { forwardsKey } from './webGuard'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { WEB_PARTITION } from '../shared/webUrl'
import { DL_PARTITION, DL_SCHEME, VIEW_CSP, canOpenWithApp, capList, extOf, markMissing, parseList, persistable, parsePrefs, resolveDownload, toRow, viewIdOf, viewType, viewUrl, withType, type DownloadEntry } from '../shared/downloads'
import { t } from '../shared/i18n'

/**
 * The owner's Downloads list. Only the owner's Browser session feeds it (main/web.ts calls trackDownload; a Bot's session cancels every download there and never reaches this file),
 * and only the main window can call these handlers (ipc.ts `handle`), so a Bot has no way to list, open or reveal a download. The renderer sees rows without paths and names an id;
 * every action resolves that id against this list (shared/downloads.ts resolveDownload: done, a regular file, directly in the real Downloads folder).
 *
 * "Open in browser" is a viewer tab in its own in-memory partition (no cookies, none shared with the web partition) that loads `tabsdl://f/<id>/<name>`: the handler below serves exactly
 * that one file, by extension-chosen type, and HTML/SVG carry a sandbox CSP (no scripts, no network). It is never file://.
 */
let list: DownloadEntry[] | null = null
const live = new Map<string, DownloadItem>()
let sendTo: () => WebContents | null = () => null
const file = () => join(app.getPath('userData'), 'downloads.json')
const items = (): DownloadEntry[] => list ??= parseList(readJsonObject(file()))
const io = { realpath: (p: string) => realpathSync(p), isFile: (p: string) => lstatSync(p).isFile() }
let prefsNow: DownloadPrefs | null = null
const prefsFile = () => join(app.getPath('userData'), 'download-prefs.json')
const prefs = (): DownloadPrefs => prefsNow ??= parsePrefs(readJsonObject(prefsFile()))
function setPrefs(p: DownloadPrefs): DownloadPrefs {
  prefsNow = p
  try { writeFileAtomic(prefsFile(), JSON.stringify(p)) } catch (e) { console.error('[desktop] download choices not saved:', (e as Error).message) }
  changed(false)
  return p
}
const rows = (): DownloadRow[] => markMissing(items(), existsSync).map((e) => toRow(e, { paused: live.get(e.id)?.isPaused(), alwaysOpen: prefs().alwaysOpen }))
const save = () => { try { writeFileAtomic(file(), JSON.stringify({ items: persistable(items()) })) } catch (e) { console.error('[desktop] downloads list not saved:', (e as Error).message) } }
let pending: ReturnType<typeof setTimeout> | undefined
function changed(persist: boolean): void {
  if (persist) save()
  if (pending) return
  pending = setTimeout(() => { pending = undefined; const wc = sendTo(); if (wc && !wc.isDestroyed()) wc.send('downloads:changed', rows()) }, 200) // progress events are many; the popover needs a few per second
}
const entry = (id: unknown): DownloadEntry | undefined => (typeof id === 'string' ? items().find((e) => e.id === id) : undefined)
const resolved = (id: unknown): string | null => resolveDownload(items(), id, app.getPath('downloads'), io)

/** How many owner downloads are still running (the quit prompt asks while this is not 0). */
export const activeDownloads = (): number => live.size

/** A path another running download is about to write, so two downloads of one name in the same moment get different names. */
export const isReserved = (path: string): boolean => items().some((e) => e.state === 'progress' && e.path === path)

/** Gatekeeper's mark on a downloaded file, so Finder and Office treat it as from the internet. Chromium normally writes it; this sets it only when it is missing (macOS; failures are ignored, the open allowlist is the other barrier). */
function quarantine(path: string): Promise<void> {
  if (process.platform !== 'darwin') return Promise.resolve()
  return new Promise((done) => {
    execFile('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path], (missing) => {
      if (!missing) return done()
      execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Tabs;${randomUUID().toUpperCase()}`, path], () => done())
    })
  })
}

/**
 * An owner download was accepted: follow it to the end. Normally it saves into Downloads at `path`; with "Ask where to save" on, a native Save panel opens (starting at `path`) and the
 * file is followed once the owner has picked a place (Cancel in the panel ends the download before it is ever listed).
 */
export function trackDownload(item: DownloadItem, path: string, priv = false): void {
  if (!prefs().ask) { item.setSavePath(path); follow(item, path, false, priv); return }
  item.setSaveDialogOptions({ defaultPath: path, title: t('Save as') })
  item.once('updated', () => { const p = item.getSavePath(); if (p) follow(item, p, true, priv) })
}

/** `priv`: a Private profile's download is listed while the app runs but never written to downloads.json (its address included); the file itself is the owner's own save. */
function follow(item: DownloadItem, path: string, asked: boolean, priv: boolean): void {
  const e: DownloadEntry = { id: randomUUID(), name: basename(path), path, url: item.getURL(), mime: item.getMimeType(), received: 0, total: Math.max(0, item.getTotalBytes()), started: Date.now(), ended: 0, state: 'progress', ...(asked ? { asked: true } : {}), ...(priv ? { private: true } : {}) }
  list = capList([e, ...items()])
  live.set(e.id, item)
  item.on('updated', () => { e.received = item.getReceivedBytes(); e.total = Math.max(0, item.getTotalBytes()); changed(false) })
  item.once('done', (_ev, state) => {
    e.ended = Date.now(); e.received = item.getReceivedBytes(); e.total = Math.max(e.received, Math.max(0, item.getTotalBytes()))
    live.delete(e.id)
    const finish = (s: DownloadEntry['state']): void => {
      e.state = s; changed(true)
      if (s === 'done' && canOpenWithApp(e.name) && prefs().alwaysOpen.includes(extOf(e.name))) { const p = resolved(e.id); if (p) void shell.openPath(p) } // "Always open files of this type": only the open allowlist, only once marked
    }
    if (state === 'completed') void quarantine(path).then(() => finish('done')) // not 'done' (so not openable) until the file is marked
    else finish(state === 'cancelled' ? 'cancelled' : 'failed')
  })
  changed(true)
}

const ownerSession = (): Session => session.fromPartition(WEB_PARTITION)
export const isDlSession = (s: Session): boolean => s === session.fromPartition(DL_PARTITION)

const NET = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:'])
let viewerLocked = false
function lockViewer(): void {
  if (viewerLocked) return
  viewerLocked = true
  const ses = session.fromPartition(DL_PARTITION)
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (e) => e.preventDefault()) // a type the viewer cannot show is not saved again
  ses.webRequest.onBeforeRequest((d, cb) => { let cancel = false; try { cancel = NET.has(new URL(d.url).protocol) } catch { cancel = true } cb({ cancel }) }) // nothing in the viewer reaches a network or a file
  ses.protocol.handle(DL_SCHEME, async (req) => {
    const id = viewIdOf(req.url), e = entry(id), real = id ? resolved(id) : null, vt = e ? viewType(e.name) : null
    if (!e || !real || !vt) return new Response('This file is not available.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    const range = req.headers.get('range')
    const r = await net.fetch(pathToFileURL(real).toString(), { bypassCustomProtocolHandlers: true, ...(range ? { headers: { range } } : {}) })
    const h = new Headers({ 'content-type': vt.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
    for (const k of ['content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(k); if (v) h.set(k, v) }
    if (vt.csp) h.set('content-security-policy', VIEW_CSP)
    return new Response(r.body, { status: r.status, headers: h })
  })
}

export function installDownloads(o: { handle: (channel: string, fn: (...args: any[]) => unknown) => void; getWindow: () => { webContents: WebContents } | null }): void {
  sendTo = () => o.getWindow()?.webContents ?? null
  const { handle } = o
  handle('downloads:list', () => rows())
  handle('downloads:cancel', (id) => { live.get(String(id))?.cancel() })
  handle('downloads:pause', (id) => { const it = live.get(String(id)); if (!it || it.isPaused()) return false; it.pause(); changed(false); return true })
  handle('downloads:resume', (id) => { const it = live.get(String(id)); if (!it || !it.canResume()) return false; it.resume(); changed(false); return true })
  handle('downloads:alwaysOpen', (id, on) => { const e = entry(id); if (!e || !canOpenWithApp(e.name)) return false; setPrefs(withType(prefs(), extOf(e.name), on === true)); return true })
  handle('downloads:prefs', () => prefs())
  handle('downloads:setAsk', (on) => setPrefs({ ...prefs(), ask: on === true }))
  handle('downloads:forgetType', (ext) => setPrefs(withType(prefs(), String(ext), false)))
  handle('downloads:remove', (id) => { const e = entry(id); if (!e) return; live.get(e.id)?.cancel(); list = items().filter((x) => x !== e); changed(true) })
  handle('downloads:clear', () => { list = items().filter((x) => x.state === 'progress'); changed(true) })
  handle('downloads:retry', (id) => {
    const e = entry(id)
    if (!e || e.private || (e.state !== 'failed' && e.state !== 'cancelled') || !/^https?:\/\//i.test(e.url)) return false // a Private download is not retried through the Default session
    list = items().filter((x) => x !== e); changed(true)
    ownerSession().downloadURL(e.url) // a new row, through the same owner will-download path
    return true
  })
  handle('downloads:open', async (id) => { const p = resolved(id), e = entry(id); return !!p && !!e && canOpenWithApp(e.name) && (await shell.openPath(p)) === '' })
  handle('downloads:reveal', (id) => { const p = resolved(id); if (!p) return false; shell.showItemInFolder(p); return true })
  handle('downloads:folder', async () => { await shell.openPath(app.getPath('downloads')) })
  handle('downloads:view', (id) => { const e = entry(id); return e && resolved(id) && viewType(e.name) ? { url: viewUrl(e.id, e.name), name: e.name } : null })

  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (params.partition !== DL_PARTITION) return
      if (!viewIdOf(params.src ?? '')) return e.preventDefault() // the viewer tab only ever loads a download viewer address
      delete prefs['preload']; delete (prefs as Record<string, unknown>)['preloadURL']
      Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, enableRemoteModule: false })
      delete (params as Record<string, unknown>)['allowpopups']
      lockViewer()
    })
    if (wc.getType() !== 'webview' || !isDlSession(wc.session)) return
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    const nav = (e: { preventDefault(): void }, url: string) => { if (!viewIdOf(url)) e.preventDefault() }
    wc.on('will-navigate', nav)
    wc.on('will-redirect', nav)
    wc.on('before-input-event', (e, input) => { // the app's shortcuts (⌘W, ⌘T...) still work while the page has the keyboard
      if (!forwardsKey(input, process.platform === 'darwin', true)) return
      const host = wc.hostWebContents
      if (!host || host.isDestroyed()) return
      e.preventDefault()
      host.send('web:key', { key: input.key, code: input.code, shift: input.shift, meta: input.meta, control: input.control, alt: input.alt })
    })
  })
}
