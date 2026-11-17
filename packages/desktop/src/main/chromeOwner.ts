import { app, safeStorage, session, webContents, type BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { registrableDomain, type OwnerCounts, type OwnerWant } from '@boathouse/protocol'
import { WEB_PARTITION } from '../shared/webUrl'
import { writeFileAtomic } from './jsonFile'
import { cookieToDetails, emptyStore, favoritesOf, fillScript, homeSites, importSummary, loginInfo, loginMatches, recordVisit, searchSites, setVisitTitle, suggest, type OwnerStore } from './chromeOwnerLogic'
import { readChrome, readProfiles, resolveChromeRoot } from './chromeOwnerRead'
import type { IpcHandle } from './ipc'

/**
 * The owner's own "Import from Chrome" for the Browser tab. Passwords, bookmarks and history are decrypted and kept here in main only, sealed with
 * Electron safeStorage (Keychain-backed) under the app's userData folder. Nothing here talks to the server, a Bot or a model (no fetch, no ./server),
 * and only counts are logged. The one place a password leaves this module is the fill into the page's isolated world.
 */
const ISOLATED_WORLD = 1117
const file = () => join(app.getPath('userData'), 'chrome-import.bin')
let cache: OwnerStore | null = null
const load = (): OwnerStore => {
  if (cache) return cache
  try { cache = existsSync(file()) ? { ...emptyStore(), ...(JSON.parse(safeStorage.decryptString(readFileSync(file()))) as Partial<OwnerStore>) } : emptyStore() } catch { cache = emptyStore() }
  return cache
}
const save = (s: OwnerStore): void => { cache = s; writeFileAtomic(file(), safeStorage.encryptString(JSON.stringify(s))) }
let timer: NodeJS.Timeout | null = null
const flush = (): void => { if (timer) { clearTimeout(timer); timer = null; if (cache) save(cache) } }
app.on('before-quit', flush)
/** One visit of the owner's own Browser tab (called by main/web.ts). Kept on this Mac, sealed; saved a few seconds later so a busy page does not rewrite the file on every navigation. */
export function visited(url: string, title: string): void {
  if (!safeStorage.isEncryptionAvailable()) return
  const s = load()
  if (!recordVisit(s.history, url, title, Date.now())) return
  if (!timer) timer = setTimeout(flush, 5_000)
}
export function visitTitle(url: string, title: string): void {
  if (!safeStorage.isEncryptionAvailable()) return
  setVisitTitle(load().history, url, title)
}
const webSession = () => session.fromPartition(WEB_PARTITION)
const counts = (s: OwnerStore): OwnerCounts => ({ cookies: s.cookies.length, sites: new Set(s.cookies.map((c) => registrableDomain(new URL(c.url).hostname))).size, passwords: s.logins.length, bookmarks: s.bookmarks.length, history: s.history.length })

/** The Browser tab's page for `guestId`, or null when it is not a Browser-tab webview. Its address is read here, never taken from the renderer. */
const guest = (id: unknown) => {
  const wc = typeof id === 'number' ? webContents.fromId(id) : undefined
  return wc && !wc.isDestroyed() && wc.getType() === 'webview' && wc.session === webSession() ? wc : null
}

async function removeCookies(s: OwnerStore): Promise<void> {
  for (const c of s.cookies) await webSession().cookies.remove(c.url, c.name).catch(() => {})
  s.cookies = []
}

const e2eRoot = resolveChromeRoot()
const fakeKeychain = process.env.BOATHOUSE_E2E === '1' // a fixture read never asks the real Keychain

export function registerChromeOwner(handle: IpcHandle, getWindow: () => BrowserWindow | null): void {
  handle('chromeOwner:profiles', () => readProfiles(e2eRoot))
  handle('chromeOwner:status', () => ({ ...counts(load()), importedAt: load().importedAt }))
  handle('chromeOwner:run', async (profile: unknown, want: Partial<OwnerWant>) => {
    const w: OwnerWant = { cookies: !!want?.cookies, passwords: !!want?.passwords, bookmarks: !!want?.bookmarks, history: !!want?.history }
    if (!Object.values(w).some(Boolean)) return { ok: false, error: 'Choose something to import.' }
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'This Mac cannot protect imported data (Keychain unavailable), so nothing was imported.' }
    try {
      const read = await readChrome(String(profile), w, { ...(e2eRoot ? { root: e2eRoot } : {}), ...(fakeKeychain ? { keychain: async () => 'fixture-keychain-password' } : {}) }, (step) => getWindow()?.webContents.send('chromeOwner:progress', step))
      const s = load()
      if (w.cookies) {
        await removeCookies(s) // a second import replaces the first
        for (const c of read.cookies) {
          const d = cookieToDetails(c, Date.now() / 1000)
          if (!d) continue
          try { await webSession().cookies.set(d); s.cookies.push({ url: d.url, name: d.name }) } catch { /* a cookie the jar refuses is skipped */ }
          c.value = ''
        }
      }
      if (w.passwords) s.logins = read.logins
      if (w.bookmarks) s.bookmarks = read.bookmarks
      if (w.history) s.history = [...s.history.filter((h) => !h.imported), ...read.history]
      s.importedAt = Date.now()
      save(s)
      const n = counts(s)
      console.log(`[desktop] chrome import: ${importSummary(n, w)}`) // counts only
      return { ok: true, counts: n, skipped: read.skippedCookies }
    } catch (e) { return { ok: false, error: (e as Error).message.slice(0, 200) } }
  })
  handle('chromeOwner:removeAll', async () => { const s = load(); await removeCookies(s); save({ ...emptyStore(), history: s.history.filter((h) => !h.imported) }) }) // recorded visits are the owner's own browsing, not imported
  handle('chromeOwner:clearHistory', () => { const s = load(); s.history = []; save(s) })
  handle('chromeOwner:suggest', (t: unknown) => suggest(load(), String(t ?? '').slice(0, 300), Date.now()))
  handle('chromeOwner:pwList', () => load().logins.map(loginInfo))
  handle('chromeOwner:pwRemove', (id: unknown) => { const s = load(); s.logins = s.logins.filter((l) => l.id !== id); save(s) })
  handle('chromeOwner:pwRemoveAll', () => { const s = load(); s.logins = []; save(s) })
  handle('chromeOwner:afList', (g: unknown) => { const wc = guest(g); return wc ? load().logins.filter((l) => loginMatches(l, wc.getURL())).map(loginInfo) : [] })
  handle('chromeOwner:afFill', async (g: unknown, id: unknown) => {
    const wc = guest(g)
    const l = load().logins.find((x) => x.id === id)
    if (!wc || !l || !loginMatches(l, wc.getURL())) return { ok: false, error: 'This page does not match that login.' }
    try {
      const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: fillScript(l.username, l.password) }])
      return r === 'none' ? { ok: false, error: 'No sign-in fields found on this page.' } : { ok: true }
    } catch { return { ok: false, error: 'The page could not be filled.' } }
  })
  handle('chromeOwner:favorites', () => favoritesOf(load()))
  handle('chromeOwner:home', () => homeSites(load()))
  handle('chromeOwner:sites', (q: unknown) => searchSites(load(), String(q ?? '')))
}
