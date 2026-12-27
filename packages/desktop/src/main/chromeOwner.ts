import { app, safeStorage, session, webContents, type BrowserWindow, type WebContents } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { browserSource, registrableDomain, type BrowserSourceId, type OwnerCounts, type OwnerWant } from '@boathouse/protocol'
import { WEB_PARTITION } from '../shared/webUrl'
import { writeFileAtomic } from './jsonFile'
import { cleanStore, cookieToDetails, emptyStore, favoritesOf, fillScript, forSite, LOGIN_FORM_SCRIPT, siteHost, historyList, homeSites, importSummary, loginInfo, loginMatches, recordVisit, searchSites, setVisitTitle, topSites, forgetVisit, suggest, type OwnerLogin, type OwnerStore } from './chromeOwnerLogic'
import { peekChrome, readChrome, readProfiles, resolveChromeRoot } from './chromeOwnerRead'
import { installedSources, rootOf, sourceRoot } from './browserSources'
import { sealer } from './seal'
import { openSealedJson } from './sealLogic'
import type { IpcHandle } from './ipc'
import { HANDED_NO_FILL, isGuestHanded, onGuestHanded } from './handedGuests'
import { onPopupWindow } from './popups'
import { isNamedProfileId } from '../shared/webProfiles'
import { profileKnown, sessionOfProfile } from './webProfiles'
import { attachAutofill, handedOver, type AutofillDeps } from './autofill'

/**
 * The owner's own "Import from Chrome" for the Browser tab. Passwords, bookmarks and history are decrypted and kept here in main only, sealed with
 * Electron safeStorage (Keychain-backed) under the app's userData folder. Nothing here talks to the server, a Bot or a model (no fetch, no ./server),
 * and only counts are logged. The one place a password leaves this module is the fill into the page's isolated world.
 */
const ISOLATED_WORLD = 1117
const file = () => join(app.getPath('userData'), 'chrome-import.bin')
let cache: OwnerStore | null = null
let sealOk = false
/** The seal is async now, so the store is read once, on first use (never at launch: nothing touches the Keychain until the owner browses or imports). IPC handlers wait for it; `visited` skips visits until it is loaded. */
let ready: Promise<void> | undefined
const ensure = (): Promise<void> => (ready ??= (async () => {
  const r = await openSealedJson(sealer, () => (existsSync(file()) ? readFileSync(file()) : undefined), emptyStore)
  cache = cleanStore(r.value)
  sealOk = r.writable
  if (!sealOk) ready = undefined // read again on next use; until then nothing is written over the file
})())
const load = (): OwnerStore => cache ?? (cache = emptyStore())
const save = async (s: OwnerStore): Promise<void> => {
  if (!sealOk) throw new Error('Imported data could not be read or protected (Keychain unavailable), so nothing was changed.')
  cache = s
  writeFileAtomic(file(), await sealer.seal(JSON.stringify(s)))
}
let timer: NodeJS.Timeout | null = null
const flush = (): Promise<void> => { if (!timer) return Promise.resolve(); clearTimeout(timer); timer = null; return cache ? save(cache).catch(() => {}) : Promise.resolve() }
let quitting = false
// Sealing is async: hold the quit until a pending history write has landed, then quit again.
app.on('before-quit', (e) => { if (!timer || quitting) return; e.preventDefault(); quitting = true; void flush().finally(() => app.quit()) })
/** Which Bot's tab set each owner guest belongs to (the renderer says so); a visit is filed under it for the per-project History. */
const tabBot = new Map<number, string>()
/** One visit of the owner's own Browser tab (called by main/web.ts). Kept on this Mac, sealed; saved a few seconds later so a busy page does not rewrite the file on every navigation. */
export function visited(url: string, title: string, guestId?: number): void {
  void ensure()
  if (!sealOk || !cache) return
  const s = load()
  if (!recordVisit(s.history, url, title, Date.now(), guestId === undefined ? undefined : tabBot.get(guestId))) return
  if (!timer) timer = setTimeout(flush, 5_000)
}
/** Chrome's own icon for a site, if the import found one (a data: URL). */
export const importedIcon = (origin: string): string | undefined => cache?.icons?.[origin]
export function visitTitle(url: string, title: string, guestId?: number): void {
  if (!sealOk || !cache) return
  setVisitTitle(load().history, url, title, guestId === undefined ? undefined : tabBot.get(guestId))
}
/** The saved logins of the owner's Chrome import, for "Copy logins to Bots" (botLoginCopy.ts): the one other place a password leaves this module, and only on the owner's click there. */
export const ownerSavedLogins = async (): Promise<OwnerLogin[]> => { await ensure(); return load().logins.map((l) => ({ ...l })) }
const webSession = () => session.fromPartition(WEB_PARTITION)
const counts = (s: OwnerStore): OwnerCounts => ({ cookies: s.cookies.length, sites: new Set(s.cookies.map((c) => registrableDomain(new URL(c.url).hostname))).size, passwords: s.logins.length, bookmarks: s.bookmarks.length, history: s.history.length })

/** The Browser tab's page for `guestId`, or null when it is not a Browser-tab webview. Its address is read here, never taken from the renderer. */
const guest = (id: unknown) => {
  const wc = typeof id === 'number' ? webContents.fromId(id) : undefined
  return wc && !wc.isDestroyed() && wc.getType() === 'webview' && wc.session === webSession() && !isGuestHanded(wc.id) ? wc : null // a tab a Bot drives gets no saved login, no sign-in offer, no import
}

/** The one place a saved password leaves this module: into the page's isolated world (a click, or autofill when `auto`). */
const fillInto = (wc: WebContents, l: OwnerLogin, auto: boolean) => wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: fillScript(l.username, l.password, auto) }])
const runIn = (wc: WebContents, code: string) => wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }])

async function removeCookies(s: OwnerStore): Promise<void> {
  for (const c of s.cookies) await webSession().cookies.remove(c.url, c.name).catch(() => {})
  s.cookies = []
}

const e2eRoot = resolveChromeRoot()
const fakeKeychain = process.env.BOATHOUSE_E2E === '1' // a fixture read never asks the real Keychain
/** The browser a caller named (default Chrome); anything else is refused. */
const sourceOf = (v: unknown): BrowserSourceId => { const s = v === undefined || v === null ? browserSource('chrome') : browserSource(v); if (!s) throw new Error('That browser cannot be imported from.'); return s.id }
const readOpts = (source: BrowserSourceId) => { const root = sourceRoot(source, e2eRoot); return { source, ...(root ? { root } : {}), ...(fakeKeychain ? { keychain: async () => 'fixture-keychain-password', secret: async () => ({ state: 'found' as const, secret: 'fixture-keychain-password' }) } : {}) } }
const CANNOT_PROTECT = process.platform === 'linux' ? 'This computer cannot protect imported data (no system keyring), so nothing was imported.' : process.platform === 'win32' ? 'This computer cannot protect imported data, so nothing was imported.' : 'This Mac cannot protect imported data (Keychain unavailable), so nothing was imported.'

export function registerChromeOwner(rawHandle: IpcHandle, getWindow: () => BrowserWindow | null): void {
  const handle: IpcHandle = (channel, fn) => rawHandle(channel, async function (...a) { await ensure(); return fn.apply(this, a) })
  // Autofill on the owner's own pages. A Bot's tab is another session and a handed tab is refused by guest(), so neither is ever filled or offered a picker.
  // An owner's popup (OAuth-style sign-in window, main/popups.ts onPopupWindow) is filled by the same rules: exact origin, top frame, hidden fields skipped, sensitive sites never automatically. It has no picker (no app UI in that window), so only the one-account auto fill applies. Never a Bot's popup (owner: false), nor one opened from a handed tab.
  const popupTab = new Map<number, number>() // owner popup id -> the tab that opened it
  const popupGuest = (id: unknown) => {
    const wc = typeof id === 'number' && popupTab.has(id) ? webContents.fromId(id) : undefined
    return wc && !wc.isDestroyed() && wc.session === webSession() && !isGuestHanded(popupTab.get(wc.id)!) ? wc : null
  }
  const afDeps: AutofillDeps = { enabled: () => load().autofill !== false, logins: () => load().logins, guest: (id) => guest(id) ?? popupGuest(id), fill: (wc, l) => fillInto(wc, l, true) as Promise<string>, run: runIn, ready: ensure }
  app.on('web-contents-created', (_e, wc) => { if (wc.getType() === 'webview') attachAutofill(wc, afDeps) })
  onPopupWindow((i) => {
    if (!i.owner || !i.tab || isGuestHanded(i.tab.id)) return
    popupTab.set(i.contents.id, i.tab.id)
    i.contents.once('destroyed', () => popupTab.delete(i.contents.id))
    attachAutofill(i.contents, afDeps)
  })
  onGuestHanded((id, on) => { if (on) void handedOver(webContents.fromId(id), afDeps) })
  handle('chromeOwner:sources', () => (process.env.BOATHOUSE_E2E === '1' ? (e2eRoot && existsSync(e2eRoot) ? [{ id: 'chrome' as const, name: 'Chrome', engine: 'chromium' as const }] : []) : installedSources())) // e2e: only the fixture Chrome
  handle('chromeOwner:profiles', (source?: unknown) => { const id = sourceOf(source); return readProfiles(sourceRoot(id, e2eRoot) ?? rootOf(browserSource(id)!), id) })
  // Linux with no keyring: Electron seals with a fixed key, so what is kept is only lightly protected, and the owner is told before importing.
  handle('chromeOwner:weakStorage', () => process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')
  let cancel = false
  rawHandle('chromeOwner:cancel', async () => { cancel = true })
  handle('chromeOwner:peek', async (profile: unknown, sourceArg?: unknown) => peekChrome(String(profile), readOpts(sourceOf(sourceArg))))
  handle('chromeOwner:status', () => ({ ...counts(load()), importedAt: load().importedAt }))
  handle('chromeOwner:run', async (profile: unknown, want: Partial<OwnerWant>, sourceArg?: unknown, into?: unknown) => {
    const named = isNamedProfileId(into) && profileKnown(into) ? sessionOfProfile(into) : null // a chosen Browser profile gets the cookies only: they sit in that profile's own session, and are cleared with it (Settings > Browser > Profiles)
    const w: OwnerWant = { cookies: !!want?.cookies, passwords: !!want?.passwords, bookmarks: !!want?.bookmarks, history: !!want?.history }
    if (named) { w.passwords = false; w.bookmarks = false; w.history = false }
    if (!Object.values(w).some(Boolean)) return { ok: false, error: 'Choose something to import.' }
    if (!sealOk) return { ok: false, error: CANNOT_PROTECT }
    cancel = false
    const CANCELLED = 'Import cancelled. Nothing was changed.'
    const stop = async () => { await new Promise((r) => setTimeout(r, 20)); if (cancel) throw new Error(CANCELLED) } // the yield lets a Cancel click arrive between parts
    try {
      const source = sourceOf(sourceArg)
      const read = await readChrome(String(profile), w, readOpts(source), async (step) => { getWindow()?.webContents.send('chromeOwner:progress', step); await stop() })
      await stop()
      getWindow()?.webContents.send('chromeOwner:progress', 'save') // from here on it cannot be cancelled
      const s = load()
      const winLocked = process.platform === 'win32' && browserSource(source)!.engine === 'chromium'
      const got = (k: keyof OwnerWant) => !read.failed.includes(k) && !(winLocked && (k === 'cookies' || k === 'passwords'))
      const ok = (k: keyof OwnerWant) => w[k] && got(k) // a part that could not be read keeps what was imported before
      if (!(Object.keys(w) as (keyof OwnerWant)[]).some(ok)) return { ok: false, error: read.note ?? (read.unsupported ? `Nothing was imported: ${browserSource(source)!.name} locks these sign-ins in a way Tabs cannot open.` : `Nothing was imported: ${browserSource(source)!.name}'s data could not be read. Quit ${browserSource(source)!.name} and try again.`) }
      if (ok('cookies') && named) {
        for (const c of read.cookies) {
          const d = cookieToDetails(c, Date.now() / 1000)
          if (d) { try { await named.cookies.set(d) } catch { /* a cookie the jar refuses is skipped */ } }
          c.value = ''
        }
      } else if (ok('cookies')) {
        if (!s.source || s.source === source) await removeCookies(s) // a second import from the same browser replaces the first; one from another browser adds to it
        s.source = source
        for (const c of read.cookies) {
          const d = cookieToDetails(c, Date.now() / 1000)
          if (!d) continue
          try { await webSession().cookies.set(d); s.cookies.push({ url: d.url, name: d.name }) } catch { /* a cookie the jar refuses is skipped */ }
          c.value = ''
        }
      }
      if (ok('passwords')) { // like cookies: the same browser replaces, another one adds
        const keep = s.pwSource && s.pwSource !== source ? s.logins.filter((l) => !read.logins.some((m) => m.origin === l.origin && m.username === l.username)) : []
        s.logins = [...keep, ...read.logins]
        s.pwSource = source
      }
      if (ok('bookmarks')) s.bookmarks = read.bookmarks
      if (w.bookmarks || w.history) s.icons = { ...s.icons, ...read.icons } // Chrome's own icons, sealed with the bookmarks
      if (ok('history')) s.history = [...s.history.filter((h) => !h.imported), ...read.history]
      s.importedAt = Date.now()
      await save(s)
      const n = counts(s)
      console.log(`[desktop] chrome import: ${importSummary(n, w)}${read.failed.length ? ` (could not read: ${read.failed.join(', ')})` : ''}`) // counts only
      return { ok: true, counts: n, skipped: read.skippedCookies, ...(read.unsupported ? { unsupported: read.unsupported } : {}), ...(read.searchEngine ? { searchEngine: read.searchEngine } : {}), ...(read.note ? { note: read.note } : {}), ...(read.failed.length ? { failed: read.failed } : {}) }
    } catch (e) { return { ok: false, error: (e as Error).message.slice(0, 200), ...((e as Error).message === CANCELLED ? { cancelled: true } : {}) } }
  })
  handle('chromeOwner:removeAll', async () => { const s = load(); await removeCookies(s); await save({ ...emptyStore(), autofill: s.autofill, history: s.history.filter((h) => !h.imported) }) }) // recorded visits are the owner's own browsing, not imported
  handle('chromeOwner:clearHistory', async () => { const s = load(); s.history = []; await save(s) })
  handle('chromeOwner:suggest', (t: unknown) => suggest(load(), String(t ?? '').slice(0, 300), Date.now()))
  handle('chromeOwner:pwList', () => load().logins.map(loginInfo))
  handle('chromeOwner:pwRemove', async (id: unknown) => { const s = load(); s.logins = s.logins.filter((l) => l.id !== id); await save(s) })
  handle('chromeOwner:pwRemoveAll', async () => { const s = load(); s.logins = []; await save(s) })
  handle('chromeOwner:afEnabled', () => load().autofill !== false)
  handle('chromeOwner:afSetEnabled', async (on: unknown) => { const s = load(); s.autofill = on !== false; await save(s) })
  if (process.env.BOATHOUSE_E2E === '1') handle('chromeOwner:e2eSeed', (l: unknown) => { ready = Promise.resolve(); sealOk = true; load().logins = (Array.isArray(l) ? l : []).map((x, i) => ({ id: `e2e-${i}`, origin: String(x.origin), username: String(x.username), password: String(x.secret) })) }) // test seam (BOATHOUSE_E2E only): fixture logins held in memory, so a test never touches Chrome, the Keychain or a sealed file
  handle('chromeOwner:afList', (g: unknown) => { const wc = guest(g); return wc ? load().logins.filter((l) => loginMatches(l, wc.getURL())).map(loginInfo) : [] })
  handle('chromeOwner:afFill', async (g: unknown, id: unknown) => {
    if (isGuestHanded(g)) return { ok: false, error: HANDED_NO_FILL }
    const wc = guest(g)
    const l = load().logins.find((x) => x.id === id)
    if (!wc || !l || !loginMatches(l, wc.getURL())) return { ok: false, error: 'This page does not match that login.' }
    try {
      const r = await fillInto(wc, l, false)
      return r === 'none' ? { ok: false, error: 'No sign-in fields found on this page.' } : { ok: true }
    } catch { return { ok: false, error: 'The page could not be filled.' } }
  })
  // The sign-in offer (owner gesture from the Browser tab, never a Bot path): does the page show a login form, and bring only this page's site from Chrome.
  handle('chromeOwner:loginForm', async (g: unknown) => {
    const wc = guest(g)
    if (!wc || !siteHost(wc.getURL())) return false
    try { return (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LOGIN_FORM_SCRIPT }])) === true } catch { return false }
  })
  handle('chromeOwner:runSite', async (g: unknown, profile: unknown, sourceArg?: unknown) => {
    const wc = guest(g)
    const pageUrl = wc?.getURL() ?? ''
    if (!wc || !siteHost(pageUrl)) return { ok: false, error: 'Tabs cannot bring a sign-in for this page.' }
    if (!sealOk) return { ok: false, error: CANNOT_PROTECT }
    try {
      // ponytail: the whole cookie and password tables are read and decrypted in main, then all but this site's are dropped unread; a SQL filter would read less.
      const source = sourceOf(sourceArg)
      const read = await readChrome(String(profile), { cookies: true, passwords: browserSource(source)!.engine === 'chromium', bookmarks: false, history: false }, readOpts(source))
      const mine = forSite(pageUrl, read.cookies, read.logins)
      if (read.note && !mine.cookies.length && !mine.logins.length) return { ok: false, error: read.note }
      const s = load()
      let cookies = 0
      for (const c of mine.cookies) {
        const d = cookieToDetails(c, Date.now() / 1000)
        if (!d) continue
        try { await webSession().cookies.set(d); cookies++; if (!s.cookies.some((x) => x.url === d.url && x.name === d.name)) s.cookies.push({ url: d.url, name: d.name }) } catch { /* a cookie the jar refuses is skipped */ }
      }
      for (const c of read.cookies) c.value = '' // no cookie value outlives the import
      s.logins = [...s.logins.filter((l) => !mine.logins.some((m) => m.origin === l.origin && m.username === l.username)), ...mine.logins]
      s.importedAt = Date.now()
      await save(s)
      console.log(`[desktop] chrome import (one site): ${importSummary({ cookies, sites: 1, passwords: mine.logins.length, bookmarks: 0, history: 0 }, { cookies: true, passwords: true, bookmarks: false, history: false })}`) // counts only
      return { ok: true, cookies, passwords: mine.logins.length }
    } catch (e) { return { ok: false, error: (e as Error).message.slice(0, 200) } }
  })
  handle('chromeOwner:favorites', () => favoritesOf(load()))
  handle('chromeOwner:bookmarkRows', () => load().bookmarks.slice(0, 5000)) // the one-time copy into the owner's own bookmarks (plugin bookmarks); owner window only
  handle('chromeOwner:home', () => homeSites(load()))
  handle('chromeOwner:history', (q: unknown, botId: unknown) => historyList(load(), String(q ?? ''), 500, typeof botId === 'string' && botId ? botId : undefined))
  handle('chromeOwner:top', (botId: unknown) => topSites(load(), 12, typeof botId === 'string' && botId ? botId : undefined))
  handle('chromeOwner:tabBot', (guestId: unknown, botId: unknown) => { if (Number.isInteger(guestId) && typeof botId === 'string') tabBot.set(guestId as number, botId) })
  handle('chromeOwner:forget', async (u: unknown) => { const s = load(); if (!forgetVisit(s.history, String(u ?? ''))) return false; await save(s); return true })
  if (process.env.BOATHOUSE_E2E === '1') handle('chromeOwner:e2eHistory', (d: unknown) => { ready = Promise.resolve(); sealOk = true; const c = cleanStore({ ...emptyStore(), ...(d as object) }); const s = load(); s.history = c.history; s.bookmarks = c.bookmarks }) // test seam (BOATHOUSE_E2E only): fixture history and bookmarks in memory, never a real profile
  handle('chromeOwner:sites', (q: unknown) => searchSites(load(), String(q ?? '')))
}
