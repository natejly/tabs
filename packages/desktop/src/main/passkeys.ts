import { app, ipcMain, safeStorage, systemPreferences, type BrowserWindow, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PasskeyAsk, PasskeyInfo, PasskeyReply, PasskeyStatus } from '@boathouse/protocol'
import type { PasskeyAnswer } from '../shared/passkeyPage'
import { isGuestHanded } from './handedGuests'
import type { IpcHandle } from './ipc'
import { writeFileAtomic } from './jsonFile'
import { addPasskey, canCreate, checkPin, createPasskey, emptyPasskeys, matching, newPin, passkeyHost, pinProblem, readCreate, readGet, rpIdFor, signIn, type Passkey, type PasskeyStore } from './passkeysLogic'
import { tabOf, takeGesture } from './popups'
import { sealer } from './seal'
import { openSealedJson } from './sealLogic'
import { isBotSession, isWebSession } from './web'
import { profileOfSession } from './webProfiles'
import { PRIVATE_PROFILE } from '../shared/webProfiles'

/**
 * Passkeys Tabs makes and keeps itself, for the owner's Browser tabs (never a Bot's, never the Private profile). Keys live in one file sealed by the system keychain and never leave main:
 * the page gets signatures only. Every use is asked in the app's own window and unlocked with Touch ID, or a PIN where there is none. The site is read from the frame that asked, not from the page.
 */
const FILE = 'passkeys.bin'
const ASK_MS = 120_000
const file = () => join(app.getPath('userData'), FILE) // beside the browser's other private files, never in the server's data folder
let store: PasskeyStore | null = null
let writable = false
let reading: Promise<void> | undefined
const ready = (): Promise<void> => (reading ??= (async () => {
  const r = await openSealedJson<PasskeyStore>(sealer, () => (existsSync(file()) ? readFileSync(file()) : undefined), emptyPasskeys)
  store = r.value; writable = r.writable
  if (!writable) reading = undefined // read again on next use; nothing is written over a file that could not be read
})())
const put = async (s: PasskeyStore): Promise<void> => {
  if (!writable) throw new Error('Passkeys could not be read or protected (keychain unavailable), so nothing was changed.')
  writeFileAtomic(file(), await sealer.seal(JSON.stringify(s)))
  store = s
}
const touchId = (): boolean => process.platform === 'darwin' && systemPreferences.canPromptTouchID()

// ---- the prompt in the app window ----
interface Held { ask: PasskeyAsk; host: WebContents; page: WebContents; end(r: PasskeyReply | null): void; check(r: PasskeyReply): Promise<string | null> }
let held: Held | null = null // one at a time: a second request while one is open is refused, as Chrome does
const byPage = new Map<string, Held>() // `${webContents id}:${the page's request id}`, for a page that gives up

/** Asks the owner and resolves with the answer once `check` accepted it (null = cancelled, gone or timed out). */
function ask(host: WebContents, page: WebContents, key: string, q: Omit<PasskeyAsk, 'id'>, check: Held['check']): Promise<PasskeyReply | null> {
  return new Promise((resolve) => {
    const id = randomUUID()
    const timer = setTimeout(() => end(null), ASK_MS)
    const gone = (): void => end(null)
    const nav = (d: { isMainFrame: boolean; isSameDocument: boolean }): void => { if (d.isMainFrame && !d.isSameDocument) end(null) }
    const end = (r: PasskeyReply | null): void => {
      if (held?.ask.id !== id) return
      held = null; byPage.delete(key); clearTimeout(timer)
      if (!page.isDestroyed()) { page.off('did-start-navigation', nav); page.off('destroyed', gone) }
      if (!host.isDestroyed()) host.send('passkeys:end', { id })
      resolve(r)
    }
    held = { ask: { ...q, id }, host, page, end, check }
    byPage.set(key, held)
    page.on('did-start-navigation', nav); page.once('destroyed', gone)
    host.send('passkeys:ask', held.ask)
  })
}

const refused = (message: string): PasskeyAnswer => ({ t: 'error', name: 'NotAllowedError', message })
const NO = 'The operation either timed out or was not allowed.' // Chrome's own words: a page learns nothing about why

/** The owner page a request came from and the window to ask in, or null when it may not use passkeys at all. */
function asker(e: IpcMainInvokeEvent, main: () => BrowserWindow | null): { page: WebContents; origin: string; host: WebContents; profile: string } | null {
  const f = e.senderFrame, page = e.sender
  if (!f || page.isDestroyed() || !isWebSession(page.session) || isBotSession(page.session)) return null
  const profile = profileOfSession(page.session)
  if (!profile || profile === PRIVATE_PROFILE) return null
  const tab = tabOf(page)
  if (!tab || isGuestHanded(tab.id) || isGuestHanded(page.id)) return null // a Bot is driving it, or the tab that opened this popup
  if (!f.top || f.top.origin !== f.origin || !passkeyHost(f.origin)) return null // the page itself only: a frame of another site cannot ask in this one's name
  const host = tab.hostWebContents ?? main()?.webContents
  return host && !host.isDestroyed() ? { page, origin: f.origin, host, profile } : null
}
const verifyKind = (): PasskeyAsk['verify'] => (touchId() ? 'touchid' : store?.pin ? 'pin' : 'new-pin')

/** Proves the owner is there: Touch ID, or the PIN (the first time, a new one is set). Returns what to tell the owner, or null when it is them. */
async function verify(kind: PasskeyAsk['verify'], reply: PasskeyReply, reason: string): Promise<string | null> {
  if (kind === 'touchid') { try { await systemPreferences.promptTouchID(reason); return null } catch { return 'Touch ID was cancelled.' } }
  if (kind === 'new-pin') {
    const bad = pinProblem(reply.pin)
    if (bad) return bad
    if (store!.pin) return 'A PIN is already set.'
    await put({ ...store!, pin: newPin(reply.pin!) })
    return null
  }
  const r = checkPin(store!.pin!, reply.pin, Date.now())
  if (JSON.stringify(r.pin) !== JSON.stringify(store!.pin)) await put({ ...store!, pin: r.pin })
  return r.ok ? null : r.error!
}

async function handle(kind: 'create' | 'get', e: IpcMainInvokeEvent, reqId: unknown, raw: unknown, main: () => BrowserWindow | null): Promise<PasskeyAnswer> {
  const from = asker(e, main)
  if (!from) return e.sender.isDestroyed() || isBotSession(e.sender.session) || isGuestHanded(tabOf(e.sender)?.id) ? refused(NO) : { t: 'native' }
  const { page, origin, host, profile } = from
  const key = `${page.id}:${String(reqId).slice(0, 60)}`
  await ready()
  if (!writable || !store) return { t: 'native' } // the keychain is unavailable: Tabs can neither open nor keep a key
  const still = (): boolean => !page.isDestroyed() && !!asker(e, main) && new URL(page.getURL()).origin === new URL(origin).origin // same page, and no Bot took it meanwhile
  const ask1 = (q: Omit<PasskeyAsk, 'id' | 'site' | 'weak' | 'url' | 'guestId'>, check: Held['check']): Promise<PasskeyReply | null> => ask(host, page, key, { ...q, site: passkeyHost(origin)!, weak: weak(), url: page.getURL(), guestId: page.id }, check)
  if (held) return refused(NO)

  if (kind === 'create') {
    const r = readCreate(raw)
    if (!r) return { t: 'native' }
    const rpId = rpIdFor(origin, r.rpId)
    if (!rpId) return { t: 'error', name: 'SecurityError', message: 'The relying party ID is not a registrable domain suffix of, nor equal to the current domain.' }
    if (!canCreate(r)) return { t: 'native' }
    if (matching(store.keys, rpId, profile, r.exclude).length && r.exclude.length) {
      await ask1({ kind: 'exists', account: r.userName, accounts: [], verify: 'none' }, async () => null)
      return { t: 'error', name: 'InvalidStateError', message: 'The authenticator was previously registered.' }
    }
    const v = verifyKind()
    const answer = await ask1({ kind: 'create', account: r.userName || r.displayName, accounts: [], verify: v }, (a) => (a.t === 'ok' ? verify(v, a, `save a passkey for ${rpId}`) : Promise.resolve(null)))
    if (answer?.t === 'key') return { t: 'native' }
    if (answer?.t !== 'ok' || !still()) return refused(NO)
    const made = createPasskey(r, { origin, rpId, profile, verified: true, now: Date.now() })
    await put({ ...store, keys: addPasskey(store.keys, made.key) }) // kept before the site hears of it: a key the site knows and Tabs lost would lock the owner out
    return made.answer
  }

  const r = readGet(raw)
  if (!r) return { t: 'native' }
  const rpId = rpIdFor(origin, r.rpId)
  if (!rpId) return { t: 'error', name: 'SecurityError', message: 'The relying party ID is not a registrable domain suffix of, nor equal to the current domain.' }
  const keys = matching(store.keys, rpId, profile, r.allow)
  if (!keys.length) {
    if (!takeGesture(page)) return refused(NO) // nothing to offer, and nobody pressed anything: no prompt out of the blue
    const a = await ask1({ kind: 'none', account: '', accounts: [], verify: 'none' }, async () => null)
    return a?.t === 'key' ? { t: 'native' } : refused(NO)
  }
  const v = verifyKind()
  let used: Passkey | undefined
  const a = await ask1({ kind: 'get', account: '', accounts: keys.map((k) => ({ id: k.id, name: k.userName || k.displayName || rpId })), verify: v }, async (x) => {
    if (x.t !== 'ok') return null
    used = keys.find((k) => k.id === (x.account ?? keys[0]!.id))
    return used ? verify(v, x, `sign in to ${rpId}`) : 'Pick an account.'
  })
  if (a?.t === 'key') return { t: 'native' }
  if (a?.t !== 'ok' || !used || !still()) return refused(NO)
  const k = store.keys.find((x) => x.id === used!.id) // it may have been removed while the prompt was open
  if (!k) return refused(NO)
  await put({ ...store, keys: store.keys.map((x) => (x.id === k.id ? { ...x, usedAt: Date.now() } : x)) }).catch(() => {}) // the date is a nicety: signing in does not wait on it
  return signIn(k, r, { origin, verified: true })
}

/** Linux without a keyring: the file is only lightly scrambled, and the owner is told. */
const weak = (): boolean => process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text'

/** The page side for one owner session (main/web.ts calls it when the session is first used). */
export const servePasskeys = (ses: Session): void => void ses.registerPreloadScript({ type: 'frame', filePath: join(__dirname, '../preload/passkeys.cjs'), matches: ['https://*/*', 'http://localhost/*', 'http://*.localhost/*'] })

export function registerPasskeys(on: IpcHandle, main: () => BrowserWindow | null): void {
  ipcMain.handle('passkey:create', (e, id, r) => handle('create', e, id, r, main))
  ipcMain.handle('passkey:get', (e, id, r) => handle('get', e, id, r, main))
  ipcMain.on('passkey:cancel', (e, id) => byPage.get(`${e.sender.id}:${String(id).slice(0, 60)}`)?.end(null))
  // Answered only by the window that was asked, and only while the request is open.
  ipcMain.handle('passkeys:answer', async (e, id: unknown, reply: unknown): Promise<string | null> => {
    const h = held
    if (!h || h.ask.id !== id || e.sender !== h.host) return null
    const r = (reply && typeof reply === 'object' ? reply : { t: 'cancel' }) as PasskeyReply
    if (r.t !== 'ok' && r.t !== 'key') { h.end(null); return null }
    const wrong = await h.check(r).catch((x: unknown) => (x instanceof Error ? x.message : 'That did not work.'))
    if (wrong) return wrong
    h.end(r)
    return null
  })
  on('passkeys:list', async (): Promise<PasskeyInfo[]> => {
    await ready()
    return store!.keys.map(({ id, rpId, userName, displayName, createdAt, usedAt }) => ({ id, site: rpId, name: userName || displayName, createdAt, ...(usedAt ? { usedAt } : {}) })).sort((a, b) => a.site.localeCompare(b.site))
  })
  on('passkeys:remove', async (id) => { await ready(); await put({ ...store!, keys: store!.keys.filter((k) => k.id !== id) }) })
  on('passkeys:status', async (): Promise<PasskeyStatus> => { await ready(); return { ok: writable, weak: weak(), unlock: touchId() ? 'touchid' : 'pin', pinSet: !!store?.pin } })
  on('passkeys:changePin', async (old, next): Promise<string | null> => {
    await ready()
    if (!store?.pin) return 'No PIN is set yet.'
    const wrong = await verify('pin', { t: 'ok', pin: String(old) }, '')
    if (wrong) return wrong
    const bad = pinProblem(next)
    if (bad) return bad
    await put({ ...store, pin: newPin(String(next)) })
    return null
  })
}
