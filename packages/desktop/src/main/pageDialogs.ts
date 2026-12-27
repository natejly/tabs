import { t, tn } from '../shared/i18n'
import { app, BrowserWindow, dialog, nativeTheme, shell, type WebContents } from 'electron'
import { jsonForScript } from '@boathouse/protocol/scriptjson'
import { join } from 'node:path'
import { externalAllowed, externalAppName, externalDetail, externalRemembers, promptableScheme, withExternalAllowed, type ExternalAllow } from './external'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { fileLinkPrompt, linkCooledDown } from '../shared/htmlPage'
import { isGuestHanded } from './handedGuests'
import { authTitle, dialogHeading, makeDialogGuard } from '../shared/pageDialogs'
import { botAuth } from './botAuth'
import { wantVibrancy, windowBg } from './window'
import { isBotSession, isWebSession } from './web'
import { isPrivateSession } from './privateSession'
import { activeDownloads } from './downloads'

/**
 * What Chrome asks the owner that Electron answers silently: "Leave site?" for a page with unsaved changes, the HTTP Basic sign-in sheet, and "Quit with downloads running?".
 * Owner tabs only: a Bot's tab always leaves, and a Bot's session never signs in (the default answer cancels the request).
 */
export const quitState = { quitting: false, signal: false }

const winOf = (wc: WebContents): BrowserWindow | null => { const h = wc.hostWebContents ?? wc; return BrowserWindow.fromWebContents(h) ?? BrowserWindow.getAllWindows()[0] ?? null }

/** beforeunload: Electron's default is to veto the unload without asking. Leave lets it go (preventDefault ignores the veto); Stay keeps the page. Called once per owner guest or popup. */
export function installLeavePrompt(wc: WebContents, bot: boolean): void {
  wc.on('will-prevent-unload', (e) => {
    if (bot || quitState.quitting) return e.preventDefault()
    if (wc.debugger.isAttached()) return // the Page domain answers it (installJsDialogs): one prompt, not two
    const o = { type: 'question' as const, buttons: [t('Leave'), t('Stay')], defaultId: 1, cancelId: 1, title: t('Leave site?'), message: t('Leave site?'), detail: t('Changes you made may not be saved.') }
    const w = winOf(wc)
    if ((w ? dialog.showMessageBoxSync(w, o) : dialog.showMessageBoxSync(o)) === 0) e.preventDefault()
  })
}

/** The origin a remembered answer is for (scheme, host and port): zoom.us over https is not zoom.us over http or another subdomain. */
const originOfPage = (u: string): string | null => { try { const o = new URL(u); return o.protocol === 'https:' || o.protocol === 'http:' ? o.origin : null } catch { return null } }

const allowFile = () => join(app.getPath('userData'), 'external-allow.json')
let allow: ExternalAllow | null = null
let privateAllow: ExternalAllow = {} // a Private tab's "always allow": in memory, never the Default list or its file
let asking = false
const allowed = (): ExternalAllow => allow ??= (() => { const o = readJsonObject<ExternalAllow>(allowFile()); return Object.fromEntries(Object.entries(o).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).filter((x): x is string => typeof x === 'string')])) })()

/**
 * A link to another app (mailto:, tel:, zoommtg:... see external.ts) an owner's page opened: "Open <app>?" with Open / Cancel and "Always allow <site> to open <app> links",
 * then handed to the OS. A scheme off that list never reaches the OS, and a page with no gesture never reaches here (popups.ts, web.ts).
 */
export function confirmExternal(wc: WebContents, url: string): void {
  const scheme = promptableScheme(url)
  if (!scheme) return
  const origin = originOfPage(wc.getURL()), name = externalAppName(scheme)
  const detail = externalDetail(scheme, url)
  if (detail === null) return // an editor link too long to read in full is never offered
  const priv = isPrivateSession(wc.session)
  const list = (): ExternalAllow => (priv ? privateAllow : allowed())
  const go = () => void shell.openExternal(url)
  if (!isGuestHanded(wc.id) && externalAllowed(list(), scheme, origin)) return go() // a tab a Bot is driving always asks
  if (asking) return // one prompt at a time: a page looping on location= must not stack dialogs
  asking = true
  const o = { type: 'question' as const, buttons: [t('Open'), t('Cancel')], defaultId: 1, cancelId: 1, title: t('Open link?'), message: scheme === 'tel' ? t('Call this number?') : t('Open {name}?', { name }), detail, ...(origin && externalRemembers(scheme) ? { checkboxLabel: t('Always allow {site} to open {name} links', { site: origin, name }) } : {}) }
  const w = winOf(wc)
  void (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o)).finally(() => { asking = false }).then((r) => {
    if (r.response !== 0) return
    if (r.checkboxChecked) {
      const next = withExternalAllowed(list(), scheme, externalRemembers(scheme) ? origin : null)
      if (priv) privateAllow = next
      else { allow = next; try { writeFileAtomic(allowFile(), JSON.stringify(allow)) } catch (e) { console.warn('[desktop] external allow list not saved', (e as Error).message) } }
    }
    go()
  })
}

/** A file page (a Library or Finder-opened HTML file) wants a Browser tab at `url`: asked first with the whole address, so a script cannot hand data out in a URL unseen. One prompt at a time; a click is no consent to what a script chose. */
let askingLink = false
const cancelHooked = new Set<number>()
const cancelled = new Map<number, number>() // guest id -> when the owner last cancelled its prompt
/** The only writer of `cancelled`: sets the entry and makes sure it is pruned when the guest is destroyed. */
export function noteCancelled(wc: WebContents): void {
  cancelled.set(wc.id, Date.now())
  if (!cancelHooked.has(wc.id)) { cancelHooked.add(wc.id); wc.once('destroyed', () => { cancelled.delete(wc.id); cancelHooked.delete(wc.id) }) }
}
export function confirmFileLink(wc: WebContents, url: string, open: () => void): void {
  const p = fileLinkPrompt(url)
  if (!p || askingLink || !linkCooledDown(cancelled.get(wc.id), Date.now())) return // a page the owner just said no to stays quiet
  askingLink = true
  const o = { type: 'question' as const, buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Open link?', ...p }
  const w = winOf(wc)
  void (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o)).finally(() => { askingLink = false }).then((r) => { if (r.response === 0) open(); else if (!wc.isDestroyed()) noteCancelled(wc) })
}

/** Quit while a download is running: ask once. True means go ahead. Not asked on a signal (the process must end) or with nothing running. */
export function confirmQuit(): boolean {
  const n = activeDownloads()
  if (!n || quitState.signal) return true
  const w = BrowserWindow.getAllWindows()[0]
  const o = { type: 'question' as const, buttons: [t('Quit'), t('Cancel')], defaultId: 1, cancelId: 1, title: t('Quit Tabs?'), message: tn(n, 'A download is in progress', '{n} downloads are in progress'), detail: t('If you quit now, the download will be cancelled.') }
  return (w ? dialog.showMessageBoxSync(w, o) : dialog.showMessageBoxSync(o)) === 0
}

/**
 * A small modal sheet over the app window for the two dialogs that need typing (HTTP sign-in, prompt()). Liquid Glass look: native vibrancy behind a transparent page where the main window has it.
 * It is as tall as what it holds, so its buttons are never cut. The page calls done(value); the answer comes back through the title, never through a navigation or an IPC channel a page could reach. Closing or Esc answers null.
 */
function sheet(wc: WebContents, height: number, title: string, body: string, script: string): Promise<unknown> {
  return new Promise((resolve) => {
    const parent = winOf(wc), vibrant = wantVibrancy()
    const win = new BrowserWindow({ width: 380, height, useContentSize: true, resizable: false, minimizable: false, maximizable: false, modal: !!parent, ...(parent ? { parent } : {}), title, show: false,
      backgroundColor: vibrant ? '#00000000' : windowBg(), ...(vibrant && { vibrancy: 'popover' as const, visualEffectState: 'active' as const }),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, javascript: true } })
    let done = false
    const finish = (v: unknown): void => { if (done) return; done = true; resolve(v); if (!win.isDestroyed()) win.destroy() }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (ev) => ev.preventDefault())
    win.once('ready-to-show', () => void win.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height) + 32').then((h: unknown) => { if (typeof h === 'number' && !win.isDestroyed()) win.setContentSize(380, Math.min(600, h)) }).catch(() => {}).finally(() => { if (!win.isDestroyed()) win.show() }))
    win.on('closed', () => finish(null))
    win.webContents.on('page-title-updated', (_ev, t) => {
      if (t !== 'DONE') return
      void win.webContents.executeJavaScript('window.__r').then((v: unknown) => finish(v ?? null), () => finish(null))
    })
    const html = `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>:root{color-scheme:${nativeTheme.shouldUseDarkColors ? 'dark' : 'light'}}html{overflow:hidden}body{font:13px system-ui;margin:16px;color:CanvasText;background:${vibrant ? 'transparent' : windowBg()}}h1{font-size:13px;font-weight:600;margin:0 0 4px;overflow-wrap:anywhere;max-height:90px;overflow:auto}p{margin:0 0 10px;opacity:.75;word-break:break-word;white-space:pre-wrap;max-height:90px;overflow:auto}
label{display:block;margin:8px 0 2px}input[type=text],input[type=password]{width:100%;box-sizing:border-box;padding:5px 7px;font:inherit;border-radius:6px;border:1px solid color-mix(in srgb,CanvasText 25%,transparent);background:color-mix(in srgb,Canvas 70%,transparent);color:inherit}
.chk{display:flex;gap:6px;align-items:center;margin-top:10px}.row{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}button{font:inherit;padding:4px 14px;border-radius:6px;border:1px solid color-mix(in srgb,CanvasText 25%,transparent);background:color-mix(in srgb,CanvasText 6%,transparent);color:inherit}button[type=submit]{background:AccentColor;color:AccentColorText;border:0}:is(input,button):focus-visible{outline:3px solid color-mix(in srgb,AccentColor 50%,transparent)}</style>
${body}<script>window.__r=null;const done=v=>{window.__r=v;document.title='DONE'};addEventListener('keydown',e=>{if(e.key==='Escape')done(null)});${script}</script>`
    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  })
}

/** HTTP Basic/Digest and proxy sign-in on the owner's Browser tabs: a small modal sheet, nothing typed goes anywhere but the callback. A Bot's tab keeps Electron's default (cancel) and the ask is recorded for its status (botAuth). */
export function installAuthPrompt(): void {
  // Client-certificate pages: a Bot's session never presents one; the owner picks (or cancels) from the list.
  app.on('select-client-certificate', (e, wc, _url, list, cb) => {
    if (!wc || !isWebSession(wc.session)) return
    e.preventDefault()
    if (isBotSession(wc.session) || !list.length) return cb()
    const shown = list.slice(0, 4)
    const o = { type: 'question' as const, buttons: [...shown.map((c) => c.subjectName.slice(0, 60)), t('Cancel')], defaultId: shown.length, cancelId: shown.length, title: t('Select a certificate'), message: t('This site asks for a certificate'), detail: t('Choose the one to sign in with.') }
    const w = winOf(wc)
    void (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o)).then((r) => { const c = shown[r.response]; if (c) cb(c); else cb() }, () => cb())
  })
  app.on('login', (e, wc, _details, info, cb) => {
    if (!wc || !isWebSession(wc.session)) return
    const a = { host: info.host + (info.port ? `:${info.port}` : ''), isProxy: info.isProxy, ...(info.realm ? { realm: info.realm } : {}) }
    if (isBotSession(wc.session)) { botAuth.set(wc.id, a); return }
    e.preventDefault()
    void sheet(wc, 230, t('Sign in'),
      `<h1 id=t></h1><form id=f><label>${t('Username')}<input type=text id=u autofocus autocomplete=off></label><label>${t('Password')}<input id=p type=password autocomplete=off></label>
<div class=row><button type=button id=c>${t('Cancel')}</button><button type=submit>${t('Sign in')}</button></div></form>`,
      `t.textContent=${jsonForScript(authTitle(a))};f.onsubmit=e=>{e.preventDefault();done([u.value,p.value])};c.onclick=()=>done(null)`).then((v) => {
      if (Array.isArray(v) && v.length === 2) cb(String(v[0]), String(v[1])); else cb()
    })
  })
}

/**
 * The page's own alert(), confirm(), prompt() and leave-page prompt on an owner's tab, answered here through the Page domain so they read "<origin> says" and offer
 * "Prevent this page from creating additional dialogs" on repeats. If the debugger cannot attach (DevTools holds it), Electron's own dialogs run as before.
 * A Bot's tab is answered through its relay (botRelayShim.ts); here it only forgets a stale sign-in ask on navigation.
 */
export function installJsDialogs(wc: WebContents, bot: boolean): void {
  if (bot) {
    wc.on('did-start-navigation', (_e, _u, _inPlace, isMain) => { if (isMain) botAuth.delete(wc.id) })
    wc.once('destroyed', () => botAuth.delete(wc.id))
    return
  }
  const guard = makeDialogGuard()
  const attach = (): void => {
    try { if (!wc.debugger.isAttached()) wc.debugger.attach('1.3'); void wc.debugger.sendCommand('Page.enable').catch(() => {}) } catch { /* DevTools or a relay holds it: the native dialogs stay */ }
  }
  const answer = (accept: boolean, promptText?: string): void => { if (!wc.isDestroyed() && wc.debugger.isAttached()) void wc.debugger.sendCommand('Page.handleJavaScriptDialog', { accept, ...(promptText !== undefined ? { promptText } : {}) }).catch(() => {}) }
  wc.on('did-start-navigation', (_e, _u, _inPlace, isMain) => { if (isMain) guard.reset() })
  wc.on('dom-ready', attach)
  wc.debugger.on('message', (_e, method, p: { type?: string; message?: string; url?: string; defaultPrompt?: string }) => {
    if (method !== 'Page.javascriptDialogOpening') return
    const type = p.type ?? 'alert', text = String(p.message ?? '').slice(0, 1000), heading = dialogHeading(p.url ?? wc.getURL())
    const w = winOf(wc)
    const box = (o: Electron.MessageBoxOptions) => (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o))
    if (type === 'beforeunload') {
      if (quitState.quitting) return answer(true)
      void box({ type: 'question', buttons: [t('Leave'), t('Stay')], defaultId: 1, cancelId: 1, title: t('Leave site?'), message: t('Leave site?'), detail: t('Changes you made may not be saved.') }).then((r) => answer(r.response === 0), () => answer(false))
      return
    }
    const g = guard.open()
    if (g.hide) return answer(false)
    const label = t('Prevent this page from creating additional dialogs')
    if (type === 'prompt') {
      void sheet(wc, g.offer ? 270 : 240, heading,
        `<h1 id=t></h1><p id=m></p><input type=text id=v autofocus autocomplete=off>${g.offer ? `<label class=chk><input type=checkbox id=k>${label}</label>` : ''}
<div class=row><button type=button id=c>${t('Cancel')}</button><button type=button id=o>${t('OK')}</button></div>`,
        `t.textContent=${jsonForScript(heading)};m.textContent=${jsonForScript(text)};v.value=${jsonForScript(String(p.defaultPrompt ?? '').slice(0, 1000))};v.select();
const r=ok=>done([ok,v.value,${g.offer ? 'k.checked' : 'false'}]);o.onclick=()=>r(true);c.onclick=()=>r(false);v.onkeydown=e=>{if(e.key==='Enter')r(true)}`).then((v) => {
        const [ok, val, stop] = Array.isArray(v) ? (v as [boolean, string, boolean]) : [false, '', false]
        if (stop) guard.suppress()
        answer(ok === true, ok === true ? String(val) : undefined)
      })
      return
    }
    const buttons = type === 'confirm' ? [t('OK'), t('Cancel')] : [t('OK')]
    void box({ type: 'none', buttons, defaultId: 0, cancelId: buttons.length - 1, title: heading, message: heading, detail: text, ...(g.offer ? { checkboxLabel: label } : {}) }).then((r) => {
      if (r.checkboxChecked) guard.suppress()
      answer(r.response === 0)
    }, () => answer(false))
  })
}
